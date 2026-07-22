/**
 * Election scope discrimination — what makes two entries compete
 * (vs elect independently in separate buckets).
 *
 * docs/pipe-tree/election.md "Scope" defines the composite key.
 * Tests cover the axes that election-and-pm-review.test.ts doesn't
 * exercise:
 *
 *   190 — pipeSystem (sewer + storm with the same MH ids never
 *         compete; both elect)
 *   191 — isContinuation (original-attempt and continuation entries
 *         live in separate buckets per scope; both elect)
 *   192 — lateral direction (forward and reverse on the same
 *         physical lateral elect independently — up to four
 *         canonical entries per (property, lateralId): forward-
 *         original, forward-continuation, reverse-original,
 *         reverse-continuation)
 */

import { expect } from "vitest";
import { test } from "../../helpers/db";
import type { PrismaTx } from "../../helpers/db";
import { buildBaselineWorld } from "../../helpers/world";
import { addr, makeSubmission, makeMainlineRun, makeLateralRun } from "../../helpers/factories";
import { getMainlineSegments } from "@/lib/infrastructure/pipe-tree/mainline";
import { getLateralStatuses } from "@/lib/infrastructure/pipe-tree/laterals";
import { lateralKey } from "@/lib/infrastructure/pipe-tree/helpers";
import { AccessPointType } from "@/lib/enum-metadata";
import { PipeSystem } from "@/lib/enum-metadata";

async function getLateral(
  tx: PrismaTx,
  projectId: number,
  laterals: Awaited<ReturnType<typeof getLateralStatuses>>["laterals"],
  houseNumber: string,
  lateralId = "L1",
) {
  // Scope to this project's properties — avoids cross-project "Spec Way"
  // collisions from non-rollback api tests.
  const property = await tx.property.findFirstOrThrow({
    where: { projectId, houseNumber, streetName: "Spec Way" },
  });
  return laterals.get(lateralKey(property.id, lateralId));
}

test("190: pipeSystem scope — sewer and storm with the same MH ids elect independently", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);

  // Two mainline runs with IDENTICAL from/to MH ids on opposite
  // pipe systems. Without pipeSystem in the election scope these
  // would compete and only one would elect; with it, both win.
  const sewerRun = await makeMainlineRun(tx, sub, {
    distance: 1100,
    pipeSystem: PipeSystem.sewer,
    from: { type: AccessPointType.MH, id: "5" },
    to: { type: AccessPointType.MH, id: "6" },
  });
  const stormRun = await makeMainlineRun(tx, sub, {
    distance: 900,
    pipeSystem: PipeSystem.storm,
    from: { type: AccessPointType.MH, id: "5" },
    to: { type: AccessPointType.MH, id: "6" },
  });

  const segments = await getMainlineSegments(world.projectId, undefined, tx);
  const sewerSegs = segments.filter((s) => s.pipeSystem === PipeSystem.sewer);
  const stormSegs = segments.filter((s) => s.pipeSystem === PipeSystem.storm);

  // Each system has its own segment with its own canonical entry.
  expect(sewerSegs).toHaveLength(1);
  expect(stormSegs).toHaveLength(1);
  expect(sewerSegs[0].entries.find((e) => e.id === sewerRun.id)?.elected).toBe(true);
  expect(stormSegs[0].entries.find((e) => e.id === stormRun.id)?.elected).toBe(true);
});

test("191: isContinuation scope — original and continuation elect in separate buckets", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);

  const original = await makeMainlineRun(tx, sub, {
    distance: 800,
    isContinuation: false,
    from: { type: AccessPointType.MH, id: "10" },
    to: { type: AccessPointType.MH, id: "11" },
    createdAt: new Date("2026-02-01T00:00:00Z"),
  });
  const continuation = await makeMainlineRun(tx, sub, {
    distance: 200,
    isContinuation: true,
    from: { type: AccessPointType.MH, id: "10" },
    to: { type: AccessPointType.MH, id: "11" },
    createdAt: new Date("2026-02-02T00:00:00Z"),
  });

  const segments = await getMainlineSegments(world.projectId, undefined, tx);
  const seg = segments.find((s) =>
    s.entries.some((e) => e.id === original.id || e.id === continuation.id),
  );

  // Both entries land on the same normalized segment but are elected
  // in their own buckets — original-attempt and continuation never
  // compete with each other.
  const originalEntry = seg?.entries.find((e) => e.id === original.id);
  const continuationEntry = seg?.entries.find((e) => e.id === continuation.id);
  expect(originalEntry?.elected).toBe(true);
  expect(continuationEntry?.elected).toBe(true);
  expect(originalEntry?.isContinuation).toBe(false);
  expect(continuationEntry?.isContinuation).toBe(true);
});

test("191b: newer continuation displaces older continuation but not the original", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);

  const original = await makeMainlineRun(tx, sub, {
    distance: 800,
    isContinuation: false,
    from: { type: AccessPointType.MH, id: "12" },
    to: { type: AccessPointType.MH, id: "13" },
    createdAt: new Date("2026-02-01T00:00:00Z"),
  });
  const olderCont = await makeMainlineRun(tx, sub, {
    distance: 200,
    isContinuation: true,
    from: { type: AccessPointType.MH, id: "12" },
    to: { type: AccessPointType.MH, id: "13" },
    createdAt: new Date("2026-02-02T00:00:00Z"),
  });
  const newerCont = await makeMainlineRun(tx, sub, {
    distance: 220,
    isContinuation: true,
    from: { type: AccessPointType.MH, id: "12" },
    to: { type: AccessPointType.MH, id: "13" },
    createdAt: new Date("2026-02-03T00:00:00Z"),
  });

  const segments = await getMainlineSegments(world.projectId, undefined, tx);
  const seg = segments.find((s) => s.entries.some((e) => e.id === original.id));

  // Original is untouched (separate bucket). The two continuations
  // compete; newest wins.
  expect(seg?.entries.find((e) => e.id === original.id)?.elected).toBe(true);
  expect(seg?.entries.find((e) => e.id === olderCont.id)?.elected).toBe(false);
  expect(seg?.entries.find((e) => e.id === newerCont.id)?.elected).toBe(true);
});

test("192: lateral direction NOT normalized at election scope — forward + reverse + their continuations all elect", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("192");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 600 }],
  });

  // Four entries on the same physical lateral L1 at 192:
  //   forward original  (M → F)
  //   forward continuation (M → F, isContinuation=true)
  //   reverse original  (F → M)
  //   reverse continuation (F → M, isContinuation=true)
  // Per docs/pipe-tree/election.md: lateral/branch direction is
  // preserved in the scope, so each lives in its own bucket and
  // all four elect independently.
  const fwdOrig = await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 30,
    isContinuation: false,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    createdAt: new Date("2026-03-01T00:00:00Z"),
  });
  const fwdCont = await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 32,
    isContinuation: true,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    createdAt: new Date("2026-03-02T00:00:00Z"),
  });
  const revOrig = await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 30,
    isContinuation: false,
    from: { type: AccessPointType.F, id: "" },
    to: { type: AccessPointType.M, id: "" },
    createdAt: new Date("2026-03-03T00:00:00Z"),
  });
  const revCont = await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 31,
    isContinuation: true,
    from: { type: AccessPointType.F, id: "" },
    to: { type: AccessPointType.M, id: "" },
    createdAt: new Date("2026-03-04T00:00:00Z"),
  });

  const { laterals } = await getLateralStatuses(world.projectId, tx);
  const lat = await getLateral(tx, world.projectId, laterals, "192");

  const ids = [fwdOrig.id, fwdCont.id, revOrig.id, revCont.id];
  const entries = lat?.segments.flatMap((s) => s.entries) ?? [];
  for (const id of ids) {
    const entry = entries.find((e) => e.id === id);
    expect(entry, `entry ${id} missing from lateral segments`).toBeDefined();
    expect(entry?.elected, `entry ${id} should be elected (own scope bucket)`).toBe(true);
  }
});
