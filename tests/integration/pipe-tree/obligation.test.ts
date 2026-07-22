/**
 * Obligation levels — Full / PL / NR. Taps carry `obligationLevelId`;
 * the address rolls up to the **strictest** (lowest id wins) across all
 * taps. Strictness changes what counts as "complete":
 *
 * - Full: lateral must reach an actual F at every building.
 * - PL: lateral reaches PL (or F or CAP) — building-level F not required.
 * - NR: address waived; excluded from completion denominators.
 *
 * Scenarios mirror the seed-spec-coverage taxonomy 130–133.
 */

import { expect } from "vitest";
import { test } from "../../helpers/db";
import type { PrismaTx } from "../../helpers/db";
import { buildBaselineWorld } from "../../helpers/world";
import { addr, makeSubmission, makeMainlineRun, makeLateralRun } from "../../helpers/factories";
import { getAddressStatuses } from "@/lib/infrastructure/pipe-tree/addresses";
import { AccessPointType } from "@/lib/enum-metadata";
import { TapObligationLevel } from "@/lib/enum-metadata";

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

test("130: Full obligation, lateral reaches F → connected + complete", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("130");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [
      {
        address: a,
        building: null,
        lateralId: "L1",
        location: 600,
        obligationLevel: TapObligationLevel.full,
      },
    ],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 34,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "130");
  expect(addrStatus?.obligationLevel).toBe(TapObligationLevel.full);
  expect(addrStatus?.status).toBe("complete");
});

test("131: PL obligation, lateral reaches PL only → connected + complete", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("131");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [
      {
        address: a,
        building: null,
        lateralId: "L1",
        location: 650,
        obligationLevel: TapObligationLevel.pl,
      },
    ],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.PL, id: "" },
    distance: 22,
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "131");
  expect(addrStatus?.obligationLevel).toBe(TapObligationLevel.pl);
  // PL replaces F: lateral reaching PL satisfies the obligation.
  expect(addrStatus?.status).toBe("complete");
});

test("132: NR obligation, no inspection → address declared, NR rollup", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("132");

  // Mainline declares 132 as NR. Operator does NOT inspect.
  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [
      {
        address: a,
        building: null,
        lateralId: "L1",
        location: 700,
        obligationLevel: TapObligationLevel.nr,
      },
    ],
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "132");
  expect(addrStatus).toBeDefined();
  expect(addrStatus?.obligationLevel).toBe(TapObligationLevel.nr);
  expect(addrStatus?.laterals).toHaveLength(0);
});

test("134: Full obligation, lateral terminates at PL only → not connected (PL is not a terminal at Full)", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("134");

  // Single-tap Full obligation. 133 covers the same outcome via a
  // mixed-tap setup that rolls up to Full; this test pins the rule
  // in isolation — under Full, terminating at PL alone is not enough,
  // even when the obligation itself isn't ambiguous.
  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [
      {
        address: a,
        building: null,
        lateralId: "L1",
        location: 800,
        obligationLevel: TapObligationLevel.full,
      },
    ],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.PL, id: "" },
    distance: 24,
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "134");
  expect(addrStatus?.obligationLevel).toBe(TapObligationLevel.full);
  // Under Full, lateral terminating at PL doesn't cover F — the
  // building_foundation_not_reached diagnostic fires.
  expect(addrStatus?.status).not.toBe("complete");
  expect(addrStatus?.diagnosticCounts["building_foundation_not_reached"]).toBeGreaterThan(0);
});

test("133: mixed PL + Full taps → strictest (Full) wins; lateral to PL fails F check", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("133");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [
      {
        address: a,
        building: null,
        lateralId: "L1",
        location: 750,
        obligationLevel: TapObligationLevel.pl,
      },
      {
        address: a,
        building: null,
        lateralId: "L1",
        location: 752,
        obligationLevel: TapObligationLevel.full,
      },
    ],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.PL, id: "" },
    distance: 24,
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "133");
  // Strictest (lower id) wins → Full.
  expect(addrStatus?.obligationLevel).toBe(TapObligationLevel.full);
  // Lateral terminated at PL — under Full obligation that doesn't satisfy
  // the per-building F check.
  expect(addrStatus?.status).not.toBe("complete");
  expect(addrStatus?.diagnosticCounts["building_foundation_not_reached"]).toBeGreaterThan(0);
});
