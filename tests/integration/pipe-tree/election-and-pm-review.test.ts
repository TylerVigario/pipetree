/**
 * Election + PM review.
 *
 * Election is pure query-time derivation: per (project, pipeType,
 * pipeSystem, directional segment-key, isContinuation) the entry with
 * the newest `createdAt` wins. PM actions (Accept = QcStatus.accepted,
 * Reject = QcStatus.rejected, Flag = QcStatus.flagged) layer on top:
 *
 * - Accept overrides a `questionable` resultCode → counts as success.
 * - Reject removes the entry from topology entirely; the next-newest
 *   non-rejected entry elects.
 * - Flag is a marker only; no effect on election or completeness.
 *
 * Scenarios mirror the seed-spec-coverage taxonomy 150–154.
 */

import { expect } from "vitest";
import { test } from "../../helpers/db";
import { buildBaselineWorld } from "../../helpers/world";
import { addr, makeSubmission, makeMainlineRun, makeLateralRun } from "../../helpers/factories";
import { getAddressStatuses } from "@/lib/infrastructure/pipe-tree/addresses";
import { getLateralStatuses } from "@/lib/infrastructure/pipe-tree/laterals";
import { lateralKey } from "@/lib/infrastructure/pipe-tree/helpers";
import { AccessPointType } from "@/lib/enum-metadata";
import { QcStatus, ResultCode } from "@/lib/enum-metadata";
import type { PrismaTx } from "../../helpers/db";

async function propertyIdFor(
  tx: PrismaTx,
  projectId: number,
  houseNumber: string,
): Promise<number> {
  // Scope to this project's properties — avoids cross-project "Spec Way"
  // collisions from non-rollback api tests.
  const property = await tx.property.findFirstOrThrow({
    where: { projectId, houseNumber, streetName: "Spec Way" },
  });
  return property.id;
}

async function getAddress(
  tx: PrismaTx,
  projectId: number,
  addresses: Awaited<ReturnType<typeof getAddressStatuses>>["addresses"],
  houseNumber: string,
) {
  return addresses.get(await propertyIdFor(tx, projectId, houseNumber));
}

async function getLateral(
  tx: PrismaTx,
  projectId: number,
  laterals: Awaited<ReturnType<typeof getLateralStatuses>>["laterals"],
  houseNumber: string,
) {
  return laterals.get(lateralKey(await propertyIdFor(tx, projectId, houseNumber), "L1"));
}

test("150: two successes, newer elects", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("150");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 1050 }],
  });
  const older = await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 30,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    createdAt: new Date("2026-01-01T00:00:00Z"),
  });
  const newer = await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 40,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    createdAt: new Date("2026-01-02T00:00:00Z"),
  });

  const { laterals } = await getLateralStatuses(world.projectId, tx);
  const lat = await getLateral(tx, world.projectId, laterals, "150");
  // Both per-entry rows present (in the same segment group), newer elected.
  const entries = lat?.segments.flatMap((s) => s.entries) ?? [];
  const olderEntry = entries.find((e) => e.id === older.id);
  const newerEntry = entries.find((e) => e.id === newer.id);
  expect(olderEntry?.elected).toBe(false);
  expect(newerEntry?.elected).toBe(true);
});

test("151: questionable, no PM determination → flagged for review, incomplete", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("151");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 1080 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 30,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    resultCode: ResultCode.questionable,
  });

  const { addresses, laterals } = await getAddressStatuses(world.projectId, tx);
  const lat = await getLateral(tx, world.projectId, laterals, "151");
  // "Has questionable" is now "at least one segment is pending_review."
  expect(lat?.segments.some((s) => s.status === "pending_review")).toBe(true);
  // Questionable doesn't satisfy completeness — address is not complete
  // and the foundation-connection diagnostic surfaces for the building
  // whose lateral blocks on PM review.
  const addrStatus = await getAddress(tx, world.projectId, addresses, "151");
  expect(addrStatus?.status).not.toBe("complete");
  expect(addrStatus?.diagnosticCounts["building_foundation_not_reached"]).toBeGreaterThan(0);
});

test("152: questionable + QC accepted → counts complete", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("152");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 1100 }],
  });
  const { id: latId } = await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 30,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    resultCode: ResultCode.questionable,
  });
  await tx.lateralInspection.update({
    where: { id: latId },
    data: { qcStatus: QcStatus.accepted },
  });

  const { addresses } = await getAddressStatuses(world.projectId, tx);
  // QC accept overrides questionable → counts as success.
  const addrStatus = await getAddress(tx, world.projectId, addresses, "152");
  expect(addrStatus?.status).toBe("complete");
  expect(addrStatus?.diagnosticCounts["building_foundation_not_reached"]).toBeUndefined();
});

test("153: older success + newer questionable QC-rejected → older elects, complete", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("153");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 1130 }],
  });
  const { id: olderId } = await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 35,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    createdAt: new Date("2026-01-01T00:00:00Z"),
  });
  const { id: newerId } = await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 25,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    resultCode: ResultCode.questionable,
    createdAt: new Date("2026-01-02T00:00:00Z"),
  });
  await tx.lateralInspection.update({
    where: { id: newerId },
    data: { qcStatus: QcStatus.rejected },
  });

  const { addresses, laterals } = await getAddressStatuses(world.projectId, tx);
  const lat = await getLateral(tx, world.projectId, laterals, "153");
  // Rejected newer drops out of topology entirely; the older success
  // is left to elect alone.
  const entries = lat?.segments.flatMap((s) => s.entries) ?? [];
  expect(entries.map((e) => e.id)).toEqual([olderId]);
  expect(entries[0]?.elected).toBe(true);
  // Reference `newerId` to silence unused-var lint without weakening intent.
  expect(entries.some((e) => e.id === newerId)).toBe(false);
  expect((await getAddress(tx, world.projectId, addresses, "153"))?.status).toBe("complete");
});

test("154: success + QC flagged → flag is marker only, election unchanged", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("154");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 1160 }],
  });
  const { id: latId } = await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 35,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
  });
  await tx.lateralInspection.update({
    where: { id: latId },
    data: { qcStatus: QcStatus.flagged },
  });

  const { addresses, laterals } = await getAddressStatuses(world.projectId, tx);
  const lat = await getLateral(tx, world.projectId, laterals, "154");
  expect(lat?.segments).toHaveLength(1);
  const entries = lat?.segments.flatMap((s) => s.entries) ?? [];
  expect(entries).toHaveLength(1);
  expect(entries[0]?.elected).toBe(true);
  expect((await getAddress(tx, world.projectId, addresses, "154"))?.status).toBe("complete");
});
