/**
 * Unlinked branches — a branch inspection at an address with no parent
 * lateral declaring the branch via a tap. The branch surfaces in the
 * address's `unlinkedBranches` array and goes to PM review for resolution
 * (retroactive tap correction, missing parent inspection arriving later,
 * or PM override).
 *
 * Scenario mirrors the seed-spec-coverage taxonomy 170.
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

test("170: branch inspection with no parent tap → surfaces in unlinkedBranches", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("170");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 1190 }],
  });
  // Lateral exists but declares NO branch taps.
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 30,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
  });
  // Branch inspection that points at a parent lateral nobody declared.
  await makeBranchRun(tx, sub, {
    address: a,
    building: null,
    lateralId: "L1",
    branchId: "B1",
    from: { type: AccessPointType.F, id: "" },
    to: { type: AccessPointType.B, id: "1" },
    distance: 14,
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "170");
  // Under the new model, unlinked branches live in `addr.branches`
  // directly. The canonical unlinked signal is zero declaring taps
  // plus an `unlinked_direct` diagnostic on the branch. The address
  // verdict rolls up to "unlinked" because the address-flat kind
  // `branch_unlinked_direct` matches the unlinked pattern.
  const unlinked =
    addrStatus?.branches.filter(
      (b) =>
        b.declaringTaps.length === 0 && b.diagnostics.some((d) => d.kind === "unlinked_direct"),
    ) ?? [];
  expect(unlinked).toHaveLength(1);
  expect(unlinked[0].branchId).toBe("B1");
  expect(addrStatus?.status).toBe("unlinked");
  expect(addrStatus?.diagnosticCounts["branch_unlinked_direct"]).toBe(1);
});
