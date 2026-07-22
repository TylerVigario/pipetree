/**
 * Continuation pairing — covers the rule that a continuation never
 * contributes an edge on its own; it must pair with an original-attempt
 * partner on the same physical segment. See
 * `docs/pipe-tree/continuation-pairing.md`.
 *
 * Each scenario below builds the minimal data via factories, then asserts
 * on `getLateralStatuses` — the canonical reader for lateral completeness.
 */

import { expect } from "vitest";
import { test } from "../../helpers/db";
import { buildBaselineWorld } from "../../helpers/world";
import { addr, makeSubmission, makeMainlineRun, makeLateralRun } from "../../helpers/factories";
import { getLateralStatuses } from "@/lib/infrastructure/pipe-tree/laterals";
import { lateralKey } from "@/lib/infrastructure/pipe-tree/helpers";
import { AccessPointType } from "@/lib/enum-metadata";
import { QcStatus, ResultCode } from "@/lib/enum-metadata";
import type { LateralStatus } from "@/lib/infrastructure/pipe-tree";
import type { PrismaTx } from "../../helpers/db";

async function getLateral(
  tx: PrismaTx,
  projectId: number,
  laterals: Map<string, LateralStatus>,
  houseNumber: string,
): Promise<LateralStatus | undefined> {
  // Scope to this project's properties — avoids cross-project "Spec Way"
  // collisions from non-rollback api tests.
  const property = await tx.property.findFirstOrThrow({
    where: { projectId, houseNumber, streetName: "Spec Way" },
  });
  return laterals.get(lateralKey(property.id, "L1"));
}

/**
 * Returns the first segment diagnostic `kind` found on the lateral, or
 * null if every segment is clean. Tests previously asserted on a flat
 * `lateral.diagnostic` string; that's now per-segment, so we flatten.
 */
function firstSegmentDiagnosticKind(lat: LateralStatus | undefined): string | null {
  if (!lat) return null;
  const diagnostics = lat.segments.flatMap((s) => s.diagnostics);
  return diagnostics[0]?.kind ?? null;
}

test("original success, no continuation → complete", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("140");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 100 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 50,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    resultCode: ResultCode.success,
  });

  const { laterals } = await getLateralStatuses(world.projectId, tx);
  const lat = await getLateral(tx, world.projectId, laterals, "140");
  expect(lat?.status).toBe("complete");
  expect(firstSegmentDiagnosticKind(lat)).toBeNull();
});

test("original M→F fail + opposite-end F→M continuation success → complete", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("141");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 100 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 50,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    resultCode: ResultCode.unsuccessful,
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 50,
    from: { type: AccessPointType.F, id: "" },
    to: { type: AccessPointType.M, id: "" },
    isContinuation: true,
    resultCode: ResultCode.success,
  });

  const { laterals } = await getLateralStatuses(world.projectId, tx);
  const lat = await getLateral(tx, world.projectId, laterals, "141");
  expect(lat?.status).toBe("complete");
  expect(firstSegmentDiagnosticKind(lat)).toBeNull();
});

test("original M→F fail + same-end M→F continuation success → complete", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("142");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 100 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 50,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    resultCode: ResultCode.unsuccessful,
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 50,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    isContinuation: true,
    resultCode: ResultCode.success,
  });

  const { laterals } = await getLateralStatuses(world.projectId, tx);
  const lat = await getLateral(tx, world.projectId, laterals, "142");
  expect(lat?.status).toBe("complete");
  expect(firstSegmentDiagnosticKind(lat)).toBeNull();
});

test("continuation only, no original → unpaired_continuation, incomplete", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("143");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 100 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 50,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    isContinuation: true,
    resultCode: ResultCode.success,
  });

  const { laterals } = await getLateralStatuses(world.projectId, tx);
  const lat = await getLateral(tx, world.projectId, laterals, "143");
  expect(
    lat?.segments.flatMap((s) => s.diagnostics).some((d) => d.kind === "unpaired_continuation"),
  ).toBe(true);
  expect(lat?.status).toBe("incomplete");
});

test("145: original unsuccessful + questionable+QcStatus.accepted continuation → complete (PM-resolved partial-success pair)", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("145");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 100 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 50,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    resultCode: ResultCode.unsuccessful,
  });
  // Continuation is questionable — unusable as-is, but PM accept
  // overrides the operator's flag so its effective state is accepted.
  // Paired with the unsuccessful original it provides an edge per
  // continuation-pairing.md; without the PM accept, the lateral would
  // sit at "incomplete + all_attempts_failed."
  const { id: contId } = await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 50,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    isContinuation: true,
    resultCode: ResultCode.questionable,
  });
  await tx.lateralInspection.update({
    where: { id: contId },
    data: { qcStatus: QcStatus.accepted },
  });

  const { laterals } = await getLateralStatuses(world.projectId, tx);
  const lat = await getLateral(tx, world.projectId, laterals, "145");
  expect(lat?.status).toBe("complete");
  expect(firstSegmentDiagnosticKind(lat)).toBeNull();
});

test("two original failures, no continuation → all_attempts_failed, incomplete", async (tx) => {
  const world = await buildBaselineWorld(tx);
  const sub = await makeSubmission(tx, world);
  const a = addr("144");

  await makeMainlineRun(tx, sub, {
    distance: 1200,
    taps: [{ address: a, building: null, lateralId: "L1", location: 100 }],
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 30,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    resultCode: ResultCode.unsuccessful,
  });
  await makeLateralRun(tx, sub, {
    address: a,
    building: null,
    distance: 35,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
    resultCode: ResultCode.unsuccessful,
  });

  const { laterals } = await getLateralStatuses(world.projectId, tx);
  const lat = await getLateral(tx, world.projectId, laterals, "144");
  expect(
    lat?.segments.flatMap((s) => s.diagnostics).some((d) => d.kind === "all_attempts_failed"),
  ).toBe(true);
  expect(lat?.status).toBe("incomplete");
});
