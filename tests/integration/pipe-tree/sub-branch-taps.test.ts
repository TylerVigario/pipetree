/**
 * Sub-branch taps — branches discovered during a branch inspection.
 *
 * docs/pipe-tree/addresses-laterals-branches.md "Branch tap" allows
 * `entryId` to point at either a lateral or a branch inspection.
 * The data model and query layer treat the two parent types
 * identically; the only constraint is that a tap.lateralId carries
 * the chain's original L* (the parent branch's `lateralId`), not the
 * parent's branchId — branchId namespacing is flat per destination
 * Property.
 *
 * Three scenarios:
 *   180 — same-address sub-branch (B1 at 200 discovers B2 at 200)
 *   181 — cross-address sub-branch (B1 at 200 discovers B2 at 201)
 *   182 — lateralId on the sub-branch tap inherits from the parent
 *         branch's lateralId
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
import { AccessPointType } from "@/lib/enum-metadata";

test("180: branch with same-address sub-branch tap creates a Tap row at the parent's Property", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("180");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 550 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 30,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    branches: [{ address: a, building: null, branchId: "B1", location: 18 }],
  });
  // Branch B1 inspection has its own sub-branch B2 at the SAME address.
  const branch = await makeBranchRun(tx, sub, {
    address: a,
    building: null,
    lateralId: "L1",
    branchId: "B1",
    from: { type: AccessPointType.F, id: "" },
    to: { type: AccessPointType.B, id: "1" },
    distance: 16,
    branches: [{ address: a, building: null, branchId: "B2", location: 8 }],
  });

  // Verify the sub-branch BranchTap row was created with the correct
  // shape: entryId points at the branch inspection, propertyId is the
  // parent's (same-address case), branchId is the new "B2".
  const subBranchTaps = await tx.branchTap.findMany({
    where: { entryId: branch.id, branchId: "B2" },
    select: { propertyId: true, lateralId: true, branchId: true },
  });
  expect(subBranchTaps).toHaveLength(1);

  const property = await tx.property.findFirstOrThrow({
    where: { projectId: world.projectId, houseNumber: "180", streetName: "Spec Way" },
  });
  expect(subBranchTaps[0].propertyId).toBe(property.id);
  expect(subBranchTaps[0].branchId).toBe("B2");
});

test("181: cross-address sub-branch — tap.propertyId differs from parent branch inspection's propertyId", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const aParent = addr("181");
  const aDest = addr("181-DEST");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: aParent, building: null, lateralId: "L1", location: 550 }],
  });
  await makeLateralRun(tx, sub, {
    address: aParent,
    building: null,
    distance: 30,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    branches: [{ address: aParent, building: null, branchId: "B1", location: 18 }],
  });
  // B1 inspection at parent address discovers B2 at a DIFFERENT address.
  // This is the cross-address sub-branch case — the FK mismatch
  // between parent.propertyId and tap.propertyId is the spec's
  // canonical signal.
  const branch = await makeBranchRun(tx, sub, {
    address: aParent,
    building: null,
    lateralId: "L1",
    branchId: "B1",
    from: { type: AccessPointType.F, id: "" },
    to: { type: AccessPointType.B, id: "1" },
    distance: 16,
    branches: [{ address: aDest, building: null, branchId: "B2", location: 8 }],
  });

  const parentProperty = await tx.property.findFirstOrThrow({
    where: { projectId: world.projectId, houseNumber: "181", streetName: "Spec Way" },
  });
  const destProperty = await tx.property.findFirstOrThrow({
    where: { projectId: world.projectId, houseNumber: "181-DEST", streetName: "Spec Way" },
  });

  const subBranchTaps = await tx.branchTap.findMany({
    where: { entryId: branch.id, branchId: "B2" },
    select: { propertyId: true, branchId: true },
  });
  expect(subBranchTaps).toHaveLength(1);
  // Cross-address signal: tap's destination differs from parent's.
  expect(subBranchTaps[0].propertyId).toBe(destProperty.id);
  expect(subBranchTaps[0].propertyId).not.toBe(parentProperty.id);
});

test("182: sub-branch tap.lateralId inherits the parent branch's lateralId (chain semantics)", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("182");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L7", location: 550 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    lateralId: "L7",
    distance: 30,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    branches: [{ address: a, building: null, branchId: "B3", location: 18 }],
  });
  // Parent branch's lateralId = L7. Sub-branch tap should carry L7,
  // not B3 — the lateralId column tracks the chain's original L*,
  // never the parent's branchId.
  const branch = await makeBranchRun(tx, sub, {
    address: a,
    building: null,
    lateralId: "L7",
    branchId: "B3",
    from: { type: AccessPointType.F, id: "" },
    to: { type: AccessPointType.B, id: "3" },
    distance: 16,
    branches: [{ address: a, building: null, branchId: "B5", location: 8 }],
  });

  const subBranchTap = await tx.branchTap.findFirstOrThrow({
    where: { entryId: branch.id, branchId: "B5" },
    select: { lateralId: true, branchId: true },
  });
  expect(subBranchTap.lateralId).toBe("L7");
  expect(subBranchTap.branchId).toBe("B5");
});
