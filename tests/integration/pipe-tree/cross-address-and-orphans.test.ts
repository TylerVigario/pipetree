/**
 * Address scope, orphaned laterals, and cross-address branches.
 *
 * - Orphaned lateral: a lateral inspection at an address with no mainline
 *   tap declaring it. Address is `unlinked`; the lateral is excluded from
 *   completeness math.
 * - Cross-address branch: a branch tap whose destination Property differs
 *   from the parent lateral's Property. The destination address gets the
 *   branch via `inboundCrossAddressBranches` even if it has no local
 *   lateral inspection of its own.
 *
 * Scenarios mirror the seed-spec-coverage taxonomy 120–122.
 */

import { expect } from "vitest";
import { test } from "../../helpers/db";
import type { PrismaTx } from "../../helpers/db";
import { buildBaselineWorld } from "../../helpers/world";
import {
  addr,
  makeSubmission,
  makeMainlineRun,
  makeLateralRun,
  makeBranchRun,
} from "../../helpers/factories";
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

test("120: lateral with no mainline tap → address unlinked", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("120");

  // Mainline run exists but does NOT declare 120.
  await makeMainlineRun(tx, sub, { distance: 1200, taps: [] });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 28,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "120");
  expect(addrStatus?.status).toBe("unlinked");
  // The lateral's BFS check would trust the operator's M label in
  // isolation, so the lateral itself surfaces normally. The address
  // is still excluded from completeness via `status === "unlinked"` —
  // the verdict is the canonical orphan signal under the new model.
});

test("121 + 122: cross-address branch — destination Property differs from parent lateral", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a122 = addr("122");
  const a121 = addr("121");

  // Mainline declares 122 only — 121 is reached purely via the
  // cross-address branch tap.
  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a122, building: null, lateralId: "L1", location: 550 }],
  });
  await makeLateralRun(tx, sub, {
    address: a122,
    building: null,
    distance: 30,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    branches: [{ address: a121, building: null, branchId: "B1", location: 18 }],
  });
  await makeBranchRun(tx, sub, {
    address: a121,
    building: null,
    lateralId: "L1",
    branchId: "B1",
    from: { type: AccessPointType.F, id: "" },
    to: { type: AccessPointType.B, id: "1" },
    distance: 16,
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);

  // 122 has a local lateral, and its cross-address outbound branch
  // lives at the destination (121) under address-first modeling —
  // not on the parent lateral.
  const status122 = await getAddress(tx, world.projectId, addresses, "122");
  expect(status122?.laterals).toHaveLength(1);
  expect(status122?.branches).toHaveLength(0);
  // 121 must show up as an address even though no mainline tap and no
  // local lateral declared it — the inbound cross-address branch alone
  // surfaces it. Under address-first, it sits on `addr.branches` with
  // `parentPropertyId !== property.id`.
  const status121 = await getAddress(tx, world.projectId, addresses, "121");
  expect(status121).toBeDefined();
  expect(status121?.branches).toHaveLength(1);
  expect(status121?.branches[0].branchId).toBe("B1");
  // Cross-address: the declaring tap's parentPropertyId (i.e. the
  // parent lateral inspection's property) differs from the branch's
  // destination property (121).
  expect(status121?.branches[0].declaringTaps[0]?.parentPropertyId).not.toBe(
    status121?.property.id,
  );

  // BranchTap.propertyId !== parent lateral inspection's propertyId is
  // the canonical cross-address signal — verify directly at the DB
  // level.
  const branchTap = await tx.branchTap.findFirstOrThrow({
    where: { projectId: world.projectId, branchId: "B1" },
    include: { property: true },
  });
  const parentInspection = await tx.lateralInspection.findFirstOrThrow({
    where: { entry: { projectId: world.projectId } },
    include: { property: true },
  });
  expect(branchTap.property.houseNumber).toBe("121");
  expect(parentInspection.property.houseNumber).toBe("122");
  expect(branchTap.propertyId).not.toBe(parentInspection.propertyId);
});
