/**
 * Incomplete-laterals scenarios — laterals declared by a mainline tap
 * but never inspected. The lateral isn't materialized as a `LateralStatus`
 * (no inspection exists), but `declaredLateralIds` tracks the obligation
 * and forces `fullyTraced = false` until each declared lateral has a
 * matching inspection.
 *
 * Scenario mirrors the seed-spec-coverage taxonomy 160.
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

test("160: L1 reaches F; L2 declared but never inspected → not fully traced", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("160");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [
      { address: a, building: null, location: 1180, lateralId: "L1" },
      { address: a, building: null, location: 1182, lateralId: "L2" },
    ],
  });
  // Inspect L1 only — L2 stays undeclared at the inspection level.
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    lateralId: "L1",
    distance: 33,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "160");

  // L1 inspection materializes; L2 has no inspection so it doesn't
  // appear in the laterals array.
  expect(addrStatus?.laterals.map((l) => l.lateralId).sort()).toEqual(["L1"]);
  // L1 reaches F so no foundation diagnostic fires for the building.
  expect(addrStatus?.diagnosticCounts["building_foundation_not_reached"]).toBeUndefined();
  // The address is not complete because the mainline tap declared L2
  // as expected work and no inspection exists for it — surfaces as the
  // `lateral_not_inspected` diagnostic kind.
  expect(addrStatus?.status).not.toBe("complete");
  expect(addrStatus?.diagnosticCounts["lateral_not_inspected"]).toBeGreaterThan(0);
});
