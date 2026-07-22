/**
 * Foundation reachability — every building at every address must have an
 * F→M path through the inspected network. See
 * `docs/pipe-tree/addresses-topology-completeness.md`.
 *
 * Each test builds the minimal data via factories: a mainline run
 * declaring the address via tap, plus the lateral / branch inspections
 * that vary the F-reach scenario.
 */

import { expect } from "vitest";
import { test } from "../../helpers/db";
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
import type { PrismaTx } from "../../helpers/db";

async function getAddress(
  tx: PrismaTx,
  projectId: number,
  addresses: Awaited<ReturnType<typeof getAddressStatuses>>["addresses"],
  houseNumber: string,
) {
  // Scope to this project's properties. Property is unique per
  // (projectId, streetName, houseNumber); without the projectId filter a
  // committed "Spec Way" row from a non-rollback api test in another
  // project can win and yield a stale id that isn't in `addresses`.
  const property = await tx.property.findFirstOrThrow({
    where: { projectId, houseNumber, streetName: "Spec Way" },
  });
  return addresses.get(property.id);
}

test("100: single building, simple M→F → connected + traced", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("100");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 50 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 35,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "100");
  expect(addrStatus?.status).toBe("complete");
  expect(addrStatus?.buildings).toHaveLength(1);
  expect(addrStatus?.buildings[0].hasF).toBe(true);
});

test("101: multi-building, both reach F via lateral + ADU branch → connected + traced", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("101");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: "Main House", lateralId: "L1", location: 100 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: "Main House",
    distance: 40,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    branches: [{ address: a, building: "ADU", branchId: "B1", location: 22 }],
  });
  await makeBranchRun(tx, sub, {
    address: a,
    building: "ADU",
    lateralId: "L1",
    branchId: "B1",
    from: { type: AccessPointType.F, id: "" },
    to: { type: AccessPointType.B, id: "1" },
    distance: 15,
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "101");
  expect(addrStatus?.status).toBe("complete");
  const buildings = addrStatus?.buildings ?? [];
  expect(buildings.map((b) => b.name).sort()).toEqual(["ADU", "Main House"]);
  expect(buildings.every((b) => b.hasF)).toBe(true);
});

test("102: multi-building, ADU branch ends at CAP → ADU lacks F", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("102");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: "Main House", lateralId: "L1", location: 150 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: "Main House",
    distance: 38,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    branches: [{ address: a, building: "ADU", branchId: "B1", location: 20 }],
  });
  await makeBranchRun(tx, sub, {
    address: a,
    building: "ADU",
    lateralId: "L1",
    branchId: "B1",
    from: { type: AccessPointType.B, id: "1" },
    to: { type: AccessPointType.CAP, id: "1" },
    distance: 12,
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "102");
  // ADU lacks an F (its branch terminates at CAP) → the
  // building_foundation_not_reached diagnostic fires for ADU. CAP is
  // still a real terminal so there's no trace-incomplete diagnostic
  // on the branch itself.
  expect(addrStatus?.status).not.toBe("complete");
  expect(addrStatus?.diagnosticCounts["building_foundation_not_reached"]).toBe(1);
  const adu_b = addrStatus?.buildings.find((b) => b.name === "ADU");
  const main_b = addrStatus?.buildings.find((b) => b.name === "Main House");
  expect(adu_b?.hasF).toBe(false);
  expect(main_b?.hasF).toBe(true);
});

test("103: composite proof M→CO 1 + CO 1→F → connected + traced", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("103");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 200 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.CO, id: "1" },
    distance: 18,
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    from: { type: AccessPointType.CO, id: "1" },
    to: { type: AccessPointType.F, id: "" },
    distance: 22,
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "103");
  expect(addrStatus?.status).toBe("complete");
});

test("104: branch-cap pattern (lateral to CAP, branch reaches F) → connected + traced", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("104");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 250 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.CAP, id: "1" },
    distance: 32,
    branches: [{ address: a, building: null, branchId: "B1", location: 18 }],
  });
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
  const addrStatus = await getAddress(tx, world.projectId, addresses, "104");
  expect(addrStatus?.status).toBe("complete");
});

test("105: any combination of building values at one address resolves to ONE Property row", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("105");

  // Mainline tap declares building null (default). Lateral inspection
  // claims building "Main House". Property identity is (project, street,
  // houseNumber) only — building lives on the per-row inspection / tap,
  // so both writes resolve to the same single Property at 105 Spec Way.
  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 300 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: "Main House",
    distance: 30,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
  });

  const properties = await tx.property.findMany({
    where: { projectId: world.projectId, houseNumber: "105", streetName: "Spec Way" },
  });
  expect(properties).toHaveLength(1);

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  const addrStatus = await getAddress(tx, world.projectId, addresses, "105");
  expect(addrStatus?.status).toBe("complete");
});
