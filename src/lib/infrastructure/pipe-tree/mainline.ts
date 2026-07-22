/**
 * Mainline-side derivation: chain graph, segment election (inline
 * newest-wins), continuation pairing, segment-level diagnostic
 * emission. `getMainlineSegments` is the authoritative primitive for
 * the mainline tier.
 *
 * Specs:
 *   - docs/pipe-tree/mainline-completeness.md (chain graph, manhole review — target state)
 *   - docs/pipe-tree/election.md (newest-wins within (project, pipeType, pipeSystem, NORMALIZED segment-key, isContinuation) — mainline collapses MH1→MH2 and MH2→MH1 into one bucket via normalizeSegmentKey; lateral/branch keeps direction)
 *   - docs/pipe-tree/continuation-pairing.md (segment pairing rules)
 *   - docs/pipe-tree/status-diagnostics.md (MainlineSegmentStatus shape)
 */

import prisma from "@/lib/db";
import { QcStatus } from "@/lib/enum-metadata";
import type { AccessPointType, PipeSystem } from "@/lib/enum-metadata";
import type { PrismaTx } from "@/lib/submissions/entries/shared";
import type {
  Diagnostic,
  LateralStatus,
  MainlineSegment,
  MainlineSegmentDiagnosticKind,
  MainlineSegmentStatus,
  MainlineTapRef,
} from "./types";
import {
  deriveSegmentVerdict,
  describeSegmentVerdict,
  mainlineSegmentDiagnostic,
  normalizeSegmentKey,
} from "./helpers";

/**
 * Get all mainline segments for a project as `MainlineSegmentStatus[]`.
 * Each segment is a `Status<V, K>` with verdict + diagnostics derived
 * via continuation pairing. `taps` is the list of lateral-declaring
 * taps found on entries in this segment (each is a `MainlineTapRef`
 * — pure discovery metadata, no embedded lateral status).
 *
 * Under the current mainline-side scope, there's no `MainlineStatus`
 * aggregate or `ManholeStatus` — those land when the manhole-review
 * workflow is built. See `docs/pipe-tree/mainline-completeness.md`.
 */
export async function getMainlineSegments(
  projectId: number,
  _existingLaterals?: Map<string, LateralStatus>,
  tx: PrismaTx = prisma,
): Promise<MainlineSegmentStatus[]> {
  const propertySelect = {
    id: true,
    houseNumber: true,
    streetName: true,
    latitude: true,
    longitude: true,
  } as const;

  const mainlineEntries = await tx.mainlineInspection.findMany({
    where: {
      entry: { projectId },
      OR: [{ qcStatus: null }, { qcStatus: { not: QcStatus.rejected } }],
    },
    include: {
      entry: {
        select: {
          id: true,
          submissionId: true,
          createdAt: true,
          notes: true,
          sortOrder: true,
          submission: {
            select: {
              workDate: true,
              user: { select: { firstName: true, lastName: true, initials: true } },
            },
          },
          mainlineTaps: {
            orderBy: { location: "asc" },
            select: {
              id: true,
              lateralId: true,
              location: true,
              building: true,
              obligationLevel: true,
              property: { select: propertySelect },
            },
          },
          attachments: {
            orderBy: [{ category: "asc" }, { createdAt: "asc" }, { id: "asc" }],
            select: {
              id: true,
              filePath: true,
              fileName: true,
              fileSize: true,
              caption: true,
              category: true,
              fileType: true,
              imageMetadata: {
                select: {
                  latitude: true,
                  longitude: true,
                  gpsAccuracy: true,
                  heading: true,
                  headingAccuracy: true,
                  pitch: true,
                  capturedAt: true,
                  captureSource: true,
                },
              },
            },
          },
        },
      },
    },
    orderBy: { entry: { sortOrder: "asc" } },
  });

  // Group entries by normalized segment key (pipe-system-scoped)
  const segmentMap = new Map<
    string,
    {
      key: string;
      baseKey: string;
      fromType: AccessPointType;
      fromId: string;
      toType: AccessPointType;
      toId: string;
      pipeSystem: PipeSystem | null;
      entries: MainlineSegment[];
      taps: MainlineTapRef[];
      seenTapIds: Set<number>;
    }
  >();

  for (const m of mainlineEntries) {
    const baseKey = normalizeSegmentKey(m.fromType, m.fromId, m.toType, m.toId);
    const key = `${m.pipeSystem}:${baseKey}`;

    if (!segmentMap.has(key)) {
      segmentMap.set(key, {
        key,
        baseKey,
        fromType: m.fromType,
        fromId: m.fromId,
        toType: m.toType,
        toId: m.toId,
        pipeSystem: m.pipeSystem,
        entries: [],
        taps: [],
        seenTapIds: new Set(),
      });
    }

    const seg = segmentMap.get(key)!;
    seg.entries.push({
      id: m.id,
      submissionId: m.entry.submissionId,
      pipeSystem: m.pipeSystem,
      fromType: m.fromType,
      fromId: m.fromId,
      toType: m.toType,
      toId: m.toId,
      distance: m.distance,
      resultCode: m.resultCode,
      qcStatus: m.qcStatus,
      isContinuation: m.isContinuation,
      visualOnly: m.visualOnly,
      elected: false,
      createdAt: m.entry.createdAt,
      direction: m.direction,
      operatorName: m.entry.submission.user.initials,
      date: m.entry.submission.workDate,
      notes: m.entry.notes,
      attachments: m.entry.attachments,
    });

    for (const tap of m.entry.mainlineTaps) {
      if (seg.seenTapIds.has(tap.id)) continue;
      seg.seenTapIds.add(tap.id);
      seg.taps.push({
        id: tap.id,
        property: {
          id: tap.property.id,
          houseNumber: tap.property.houseNumber,
          streetName: tap.property.streetName,
          latitude: tap.property.latitude,
          longitude: tap.property.longitude,
        },
        building: tap.building,
        lateralId: tap.lateralId,
        location: tap.location,
        obligationLevel: tap.obligationLevel,
        parentMainlineEntryId: m.id,
        parentMainlineSegmentKey: baseKey,
      });
    }
  }

  // Query-time election within each segment group. Originals and
  // continuations bucket separately (complementary, not competing).
  for (const seg of segmentMap.values()) {
    const originalGroup: MainlineSegment[] = [];
    const continuationGroup: MainlineSegment[] = [];
    for (const e of seg.entries) {
      (e.isContinuation ? continuationGroup : originalGroup).push(e);
    }
    for (const group of [originalGroup, continuationGroup]) {
      if (group.length === 0) continue;
      let winner = group[0];
      for (const e of group) {
        const dt = e.createdAt.getTime() - winner.createdAt.getTime();
        if (dt > 0 || (dt === 0 && e.id > winner.id)) winner = e;
      }
      for (const e of group) {
        e.elected = e === winner;
      }
    }
  }

  // Build MainlineSegmentStatus objects with verdicts + diagnostics
  const result: MainlineSegmentStatus[] = [];
  for (const seg of segmentMap.values()) {
    const bestDistance = Math.max(
      0,
      ...seg.entries.filter((e) => e.elected).map((e) => e.distance ?? 0),
    );
    const { verdict, kind } = deriveSegmentVerdict(seg.entries);
    const diagnostics: Diagnostic<MainlineSegmentDiagnosticKind>[] = kind
      ? [mainlineSegmentDiagnostic(kind, seg.baseKey)]
      : [];
    const diagnosticCounts: Partial<Record<MainlineSegmentDiagnosticKind, number>> = kind
      ? { [kind]: 1 }
      : {};

    result.push({
      key: seg.key,
      fromType: seg.fromType,
      fromId: seg.fromId,
      toType: seg.toType,
      toId: seg.toId,
      pipeSystem: seg.pipeSystem,
      distance: bestDistance,
      entries: seg.entries,
      taps: seg.taps,
      status: verdict,
      statusDescription: describeSegmentVerdict(verdict, kind),
      diagnostics,
      diagnosticCounts,
    });
  }

  // Stable sort by first access-point ID (numeric where possible)
  result.sort((a, b) => {
    const aId = parseInt(a.fromId) || 0;
    const bId = parseInt(b.fromId) || 0;
    return aId - bId;
  });

  return result;
}
