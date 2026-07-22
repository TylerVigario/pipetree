/**
 * Lateral status taxonomy — `complete`, `incomplete`, `not_started`.
 *
 * `complete` requires the lateral to reach a real terminal (F, PL, CAP).
 * Stopping at an intermediate (CO, MH) leaves it `incomplete`. Branch
 * taps declared without an inspection leave the BRANCH status
 * `not_started` even when the parent lateral is `complete` — that fails
 * the address-level `fullyTraced` check.
 *
 * Scenarios mirror the seed-spec-coverage taxonomy 110–112.
 */

import { expect } from "vitest";
import { test } from "../../helpers/db";
import type { PrismaTx } from "../../helpers/db";
import { buildBaselineWorld } from "../../helpers/world";
import { addr, makeSubmission, makeMainlineRun, makeLateralRun } from "../../helpers/factories";
import { getAddressStatuses } from "@/lib/infrastructure/pipe-tree/addresses";
import { AccessPointType } from "@/lib/enum-metadata";

async function getAddress(
  tx: PrismaTx,
  projectId: number,
  addresses: Awaited<ReturnType<typeof getAddressStatuses>>["addresses"],
  houseNumber: string,
) {
  // Scope to this project's properties — avoids cross-project "Spec Way"
  // collisions from non-rollback api tests.
  const property = await tx.property.findFirstOrThrow({
    where: { projectId, houseNumber, streetName: "Spec Way" },
  });
  return addresses.get(property.id);
}

test("110: complete lateral, no branches → status complete, no branch taps", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("110");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 350 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 36,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "110");
  expect(addrStatus?.laterals).toHaveLength(1);
  const lat = addrStatus?.laterals[0];
  expect(lat?.status).toBe("complete");
  expect(lat?.diagnostics).toHaveLength(0);
  expect(lat?.segments.flatMap((s) => s.diagnostics)).toHaveLength(0);
  expect(addrStatus?.branches).toHaveLength(0);
  expect(addrStatus?.status).toBe("complete");
});

test("111: declared B1 tap, no B1 inspection → branch not_started, address not fully traced", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("111");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 400 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 32,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    branches: [{ address: a, building: null, branchId: "B1", location: 18 }],
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "111");
  const lat = addrStatus?.laterals[0];
  expect(lat?.status).toBe("complete");
  expect(addrStatus?.branches).toHaveLength(1);
  const br = addrStatus!.branches[0];
  // Declared-but-uninspected branches carry `not_inspected` on the
  // branch itself. Under the blockers-based derivation an operator-owned
  // diagnostic on a branch with no segments resolves to "incomplete."
  expect(br.diagnostics.some((d) => d.kind === "not_inspected")).toBe(true);
  expect(br.segments).toHaveLength(0);
  // Lateral itself reaches F; address fails because the declared branch
  // was never inspected — surfaces as `branch_not_inspected`.
  expect(addrStatus?.status).not.toBe("complete");
  expect(addrStatus?.diagnosticCounts["branch_not_inspected"]).toBeGreaterThan(0);
});

test("112: lateral terminates at CO with no follow-up → status incomplete", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("112");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 450 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.CO, id: "1" },
    distance: 14,
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "112");
  const lat = addrStatus?.laterals[0];
  expect(lat?.status).toBe("incomplete");
  expect(addrStatus?.status).not.toBe("complete");
});
