/**
 * Per-lateral derivation: `getLateralStatuses` resolves taps and
 * inspection entries into lateral + branch + orphaned-branch shapes,
 * runs query-time election (`markElected`, newest-wins per scope), and
 * builds per-entity diagnostics. Caller for `addresses.ts` and the
 * lateral-side completion math.
 *
 * Specs:
 *   - docs/pipe-tree/election.md (markElected — query-time, never stored)
 *   - docs/pipe-tree/addresses-laterals-branches.md (tap → lateral / branch binding rules)
 *   - docs/pipe-tree/status-diagnostics.md (LateralStatus + BranchStatus shapes)
 */

import prisma from "@/lib/db";
import {
  AccessPointType,
  BranchTapObligationLevel,
  QcStatus,
  TapObligationLevel,
} from "@/lib/enum-metadata";
import type { PrismaTx } from "@/lib/submissions/entries/shared";
import type {
  BranchDiagnosticKind,
  BranchSegmentStatus,
  BranchStatus,
  BranchTapRef,
  Diagnostic,
  LateralDiagnosticKind,
  LateralSegmentStatus,
  LateralStatus,
  MainlineTapRef,
  PropertyRef,
  SegmentEntryBase,
} from "./types";
import {
  branchDiagnostic,
  branchKey,
  branchSegmentDiagnostic,
  deriveSegmentVerdict,
  deriveVerdictFromBlockers,
  describeSegmentVerdict,
  describeStatus,
  lateralDiagnostic,
  lateralKey,
  lateralSegmentDiagnostic,
  normalizeSegmentKey,
  PL_TERMINAL_TYPES,
  TERMINAL_TYPES,
  reachesAnyTarget,
  strictestBranchObligation,
  strictestMainlineObligation,
} from "./helpers";

// ============================================================================
// Query-time election
// ============================================================================

/**
 * For each lateral/branch, pick the canonical run in each
 * (pipeSystem, directional from→to, isContinuation) scope by taking
 * the newest `createdAt` (id breaks ties). Mutates `elected` in place.
 */
function markElected(segments: SegmentEntryBase[]): void {
  const groups = new Map<string, SegmentEntryBase[]>();
  for (const seg of segments) {
    const sys = seg.pipeSystem ?? "null";
    const cont = seg.isContinuation ? "c" : "o";
    const key = `${sys}|${seg.fromType}:${seg.fromId}|${seg.toType}:${seg.toId}|${cont}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(seg);
  }
  for (const group of groups.values()) {
    let winner = group[0];
    for (const seg of group) {
      const dt = seg.createdAt.getTime() - winner.createdAt.getTime();
      if (dt > 0 || (dt === 0 && seg.id > winner.id)) winner = seg;
    }
    for (const seg of group) {
      seg.elected = seg === winner;
    }
  }
}

/** Canonical PropertyRef snapshot from a Prisma row. */
function toPropertyRef(p: {
  id: number;
  houseNumber: string;
  streetName: string;
  latitude: number;
  longitude: number;
}): PropertyRef {
  return {
    id: p.id,
    houseNumber: p.houseNumber,
    streetName: p.streetName,
    latitude: p.latitude,
    longitude: p.longitude,
  };
}

// ============================================================================
// Segment-status grouping
// ============================================================================

/**
 * Group per-entry rows by normalized directional key into segment-status
 * groups. Returns one `LateralSegmentStatus` or `BranchSegmentStatus`
 * per unique physical segment, with entries inside and verdict+diagnostics
 * derived via continuation-pairing.
 *
 * `obligationLevel` on each group is populated by the caller after
 * parent obligation is known.
 */
function groupSegmentsForLateral(
  entries: SegmentEntryBase[],
  lateralKeyValue: string,
): LateralSegmentStatus[] {
  const groups = new Map<string, SegmentEntryBase[]>();
  const bestDistance = new Map<string, number>();

  for (const entry of entries) {
    const key = normalizeSegmentKey(entry.fromType, entry.fromId, entry.toType, entry.toId);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(entry);
    if (entry.distance != null) {
      bestDistance.set(key, Math.max(bestDistance.get(key) ?? 0, entry.distance));
    }
  }

  const out: LateralSegmentStatus[] = [];
  for (const [key, groupEntries] of groups) {
    const first = groupEntries[0];
    const { verdict, kind } = deriveSegmentVerdict(groupEntries);
    const diagnostics: Diagnostic<import("./types").LateralSegmentDiagnosticKind>[] = kind
      ? [lateralSegmentDiagnostic(kind, key, lateralKeyValue)]
      : [];
    const diagnosticCounts: Partial<
      Record<import("./types").LateralSegmentDiagnosticKind, number>
    > = kind ? { [kind]: 1 } : {};

    out.push({
      key,
      fromType: first.fromType,
      fromId: first.fromId,
      toType: first.toType,
      toId: first.toId,
      pipeSystem: first.pipeSystem,
      distance: bestDistance.get(key) ?? 0,
      entries: groupEntries,
      obligationLevel: TapObligationLevel.full, // filled in by caller
      status: verdict,
      statusDescription: describeSegmentVerdict(verdict, kind),
      diagnostics,
      diagnosticCounts,
    });
  }
  return out;
}

function groupSegmentsForBranch(
  entries: SegmentEntryBase[],
  branchKeyValue: string,
): BranchSegmentStatus[] {
  const groups = new Map<string, SegmentEntryBase[]>();
  const bestDistance = new Map<string, number>();

  for (const entry of entries) {
    const key = normalizeSegmentKey(entry.fromType, entry.fromId, entry.toType, entry.toId);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(entry);
    if (entry.distance != null) {
      bestDistance.set(key, Math.max(bestDistance.get(key) ?? 0, entry.distance));
    }
  }

  const out: BranchSegmentStatus[] = [];
  for (const [key, groupEntries] of groups) {
    const first = groupEntries[0];
    const { verdict, kind } = deriveSegmentVerdict(groupEntries);
    const diagnostics: Diagnostic<import("./types").BranchSegmentDiagnosticKind>[] = kind
      ? [branchSegmentDiagnostic(kind, key, branchKeyValue)]
      : [];
    const diagnosticCounts: Partial<Record<import("./types").BranchSegmentDiagnosticKind, number>> =
      kind ? { [kind]: 1 } : {};

    out.push({
      key,
      fromType: first.fromType,
      fromId: first.fromId,
      toType: first.toType,
      toId: first.toId,
      pipeSystem: first.pipeSystem,
      distance: bestDistance.get(key) ?? 0,
      entries: groupEntries,
      obligationLevel: BranchTapObligationLevel.requested, // placeholder; filled in by caller
      status: verdict,
      statusDescription: describeSegmentVerdict(verdict, kind),
      diagnostics,
      diagnosticCounts,
    });
  }
  return out;
}

// ============================================================================
// Main query
// ============================================================================

/**
 * Query the project's pipe-tree primitives. Returns per-lateral and
 * per-branch Status<V, K> objects with segment-statuses, diagnostics,
 * declaringTaps/subBranchTaps, and denormalized obligation — ready to
 * be composed into AddressStatus by `addresses.ts`.
 */
export async function getLateralStatuses(
  projectId: number,
  tx: PrismaTx = prisma,
): Promise<{
  laterals: Map<string, LateralStatus>;
  branches: Map<string, BranchStatus>;
}> {
  const propertySelect = {
    id: true,
    houseNumber: true,
    streetName: true,
    latitude: true,
    longitude: true,
  } as const;

  const [lateralEntries, branchEntries, mainlineTaps, branchTaps] = await Promise.all([
    tx.lateralInspection.findMany({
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
            submission: {
              select: {
                workDate: true,
                user: { select: { initials: true } },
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
        property: { select: propertySelect },
      },
    }),
    tx.branchInspection.findMany({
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
            submission: {
              select: {
                workDate: true,
                user: { select: { initials: true } },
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
        property: { select: propertySelect },
      },
    }),
    tx.mainlineTap.findMany({
      where: { projectId },
      select: {
        id: true,
        entryId: true,
        lateralId: true,
        location: true,
        building: true,
        obligationLevel: true,
        property: { select: propertySelect },
      },
    }),
    tx.branchTap.findMany({
      where: { projectId },
      select: {
        id: true,
        entryId: true,
        lateralId: true,
        branchId: true,
        location: true,
        building: true,
        branchObligationLevel: true,
        property: { select: propertySelect },
      },
    }),
  ]);

  // Strictest mainline obligation per property — drives terminal-set
  // selection for both laterals (their own declaring taps) and
  // branches (their destination address's obligation, per spec
  // `addresses-topology-completeness.md` "Branch terminal set:
  // governed by destination address"). Full < PL < NR.
  // Default Full when a property has no mainline taps (the same
  // unlinked-default rule applied at the lateral level).
  const obligationByPropertyId = new Map<number, TapObligationLevel>();
  for (const t of mainlineTaps) {
    const prev = obligationByPropertyId.get(t.property.id);
    const next = prev ? strictestMainlineObligation([prev, t.obligationLevel]) : t.obligationLevel;
    obligationByPropertyId.set(t.property.id, next);
  }

  // --- Build LateralStatus shells (no diagnostics yet) ---

  const lateralMap = new Map<string, LateralStatus>();

  for (const li of lateralEntries) {
    const property = toPropertyRef(li.property);
    const key = lateralKey(property.id, li.lateralId);

    if (!lateralMap.has(key)) {
      lateralMap.set(key, {
        key,
        property,
        building: li.building,
        lateralId: li.lateralId,
        totalDistance: 0,
        segments: [],
        declaringTaps: [],
        subBranchTaps: [],
        obligationLevel: TapObligationLevel.nr, // filled in after declaringTaps
        status: "not_started",
        statusDescription: "",
        diagnostics: [],
        diagnosticCounts: {},
      });
    }
  }

  // --- Collect per-entry segments per lateral ---

  const lateralEntriesByKey = new Map<string, SegmentEntryBase[]>();

  for (const li of lateralEntries) {
    const key = lateralKey(li.property.id, li.lateralId);
    if (!lateralEntriesByKey.has(key)) lateralEntriesByKey.set(key, []);
    lateralEntriesByKey.get(key)!.push({
      id: li.id,
      submissionId: li.entry.submissionId,
      pipeSystem: li.pipeSystem,
      fromType: li.fromType,
      fromId: li.fromId,
      toType: li.toType,
      toId: li.toId,
      distance: li.distance,
      resultCode: li.resultCode,
      qcStatus: li.qcStatus,
      isContinuation: li.isContinuation,
      visualOnly: li.visualOnly,
      elected: false,
      createdAt: li.entry.createdAt,
      direction: null,
      operatorName: li.entry.submission.user.initials,
      date: li.entry.submission.workDate,
      notes: li.entry.notes,
      attachments: li.entry.attachments,
    });
  }

  // Elect + group into segment statuses
  for (const [key, entries] of lateralEntriesByKey) {
    markElected(entries);
    const lat = lateralMap.get(key);
    if (!lat) continue;
    lat.segments = groupSegmentsForLateral(entries, key);
    lat.totalDistance = entries
      .filter((s) => s.elected)
      .reduce((sum, s) => sum + (s.distance ?? 0), 0);
  }

  // --- Build BranchStatus shells ---

  const branchMap = new Map<string, BranchStatus>();
  const branchEntriesByKey = new Map<string, SegmentEntryBase[]>();

  for (const bi of branchEntries) {
    const property = toPropertyRef(bi.property);
    const key = branchKey(property.id, bi.lateralId, bi.branchId);

    if (!branchMap.has(key)) {
      branchMap.set(key, {
        key,
        property,
        lateralId: bi.lateralId,
        branchId: bi.branchId,
        totalDistance: 0,
        segments: [],
        declaringTaps: [],
        subBranchTaps: [],
        obligationLevel: BranchTapObligationLevel.requested,
        status: "not_started",
        statusDescription: "",
        diagnostics: [],
        diagnosticCounts: {},
      });
    }

    if (!branchEntriesByKey.has(key)) branchEntriesByKey.set(key, []);
    branchEntriesByKey.get(key)!.push({
      id: bi.id,
      submissionId: bi.entry.submissionId,
      pipeSystem: bi.pipeSystem,
      fromType: bi.fromType,
      fromId: bi.fromId,
      toType: bi.toType,
      toId: bi.toId,
      distance: bi.distance,
      resultCode: bi.resultCode,
      qcStatus: bi.qcStatus,
      isContinuation: bi.isContinuation,
      visualOnly: bi.visualOnly,
      elected: false,
      createdAt: bi.entry.createdAt,
      direction: null,
      operatorName: bi.entry.submission.user.initials,
      date: bi.entry.submission.workDate,
      notes: bi.entry.notes,
      attachments: bi.entry.attachments,
    });
  }

  for (const [key, entries] of branchEntriesByKey) {
    markElected(entries);
    const br = branchMap.get(key);
    if (!br) continue;
    br.segments = groupSegmentsForBranch(entries, key);
    br.totalDistance = entries
      .filter((s) => s.elected)
      .reduce((sum, s) => sum + (s.distance ?? 0), 0);
  }

  // --- Pre-populate branchMap for tap-declared-but-uninspected triples ---
  //
  // If a tap declares a branch that no BranchInspection exists for, we
  // still need a BranchStatus in the map so the composer can see it.

  for (const tap of branchTaps) {
    const property = toPropertyRef(tap.property);
    const key = branchKey(property.id, tap.lateralId, tap.branchId);
    if (!branchMap.has(key)) {
      branchMap.set(key, {
        key,
        property,
        lateralId: tap.lateralId,
        branchId: tap.branchId,
        totalDistance: 0,
        segments: [],
        declaringTaps: [],
        subBranchTaps: [],
        obligationLevel: BranchTapObligationLevel.requested,
        status: "not_started",
        statusDescription: "",
        diagnostics: [],
        diagnosticCounts: {},
      });
    }
  }

  // --- Build tap-lookup indices ---

  // Map inspection entry id → the LateralStatus/BranchStatus it belongs to
  const entryToLateral = new Map<number, LateralStatus>();
  for (const li of lateralEntries) {
    const key = lateralKey(li.property.id, li.lateralId);
    const lat = lateralMap.get(key);
    if (lat) entryToLateral.set(li.id, lat);
  }

  const entryToBranch = new Map<number, BranchStatus>();
  for (const bi of branchEntries) {
    const key = branchKey(bi.property.id, bi.lateralId, bi.branchId);
    const br = branchMap.get(key);
    if (br) entryToBranch.set(bi.id, br);
  }

  // --- Lateral declaring taps (from mainline taps) ---

  // Map lateralKey → MainlineTapRef[] declaring it
  const mainlineTapsByLateralKey = new Map<string, MainlineTapRef[]>();

  // Need mainline inspection entries to resolve parent segment keys.
  // Fetch them minimally — entryId, property/segment keys.
  const mainlineEntryIds = [...new Set(mainlineTaps.map((t) => t.entryId))];
  const mainlineInspections =
    mainlineEntryIds.length > 0
      ? await tx.mainlineInspection.findMany({
          where: { id: { in: mainlineEntryIds } },
          select: {
            id: true,
            fromType: true,
            fromId: true,
            toType: true,
            toId: true,
          },
        })
      : [];
  const mainlineEntryInfo = new Map<
    number,
    { fromType: AccessPointType; fromId: string; toType: AccessPointType; toId: string }
  >();
  for (const mi of mainlineInspections) {
    mainlineEntryInfo.set(mi.id, {
      fromType: mi.fromType,
      fromId: mi.fromId,
      toType: mi.toType,
      toId: mi.toId,
    });
  }

  for (const t of mainlineTaps) {
    const propertyRef = toPropertyRef(t.property);
    const key = lateralKey(propertyRef.id, t.lateralId);
    const info = mainlineEntryInfo.get(t.entryId);
    const parentSegmentKey = info
      ? normalizeSegmentKey(info.fromType, info.fromId, info.toType, info.toId)
      : "";
    const ref: MainlineTapRef = {
      id: t.id,
      property: propertyRef,
      building: t.building,
      lateralId: t.lateralId,
      location: t.location,
      obligationLevel: t.obligationLevel,
      parentMainlineEntryId: t.entryId,
      parentMainlineSegmentKey: parentSegmentKey,
    };
    if (!mainlineTapsByLateralKey.has(key)) mainlineTapsByLateralKey.set(key, []);
    mainlineTapsByLateralKey.get(key)!.push(ref);
  }

  // Attach mainline-tap refs to LateralStatus.declaringTaps. If a mainline
  // tap declares a lateral that has no LateralInspection (tap-declared,
  // never inspected), the lateral isn't in lateralMap — that's fine; it
  // shows up at the address level as `lateral_not_inspected`.
  for (const [key, refs] of mainlineTapsByLateralKey) {
    const lat = lateralMap.get(key);
    if (!lat) continue;
    lat.declaringTaps = refs;
    lat.obligationLevel = strictestMainlineObligation(refs.map((r) => r.obligationLevel));
  }

  // Set obligation for laterals with no declaring taps (unlinked)
  for (const lat of lateralMap.values()) {
    if (lat.declaringTaps.length === 0) {
      lat.obligationLevel = TapObligationLevel.full; // default when unlinked
    }
  }

  // Propagate obligation to lateral segments
  for (const lat of lateralMap.values()) {
    for (const seg of lat.segments) {
      seg.obligationLevel = lat.obligationLevel;
    }
  }

  // --- Branch declaring taps + chain-root walk ---

  const declaringTapByBranchKey = new Map<string, (typeof branchTaps)[number]>();
  for (const tap of branchTaps) {
    declaringTapByBranchKey.set(branchKey(tap.property.id, tap.lateralId, tap.branchId), tap);
  }

  // Walk up chain to find root lateral. Returns the LateralStatus or null.
  function findChainRootLateral(entryId: number): LateralStatus | null {
    const visited = new Set<number>();
    let current = entryId;
    while (!visited.has(current)) {
      visited.add(current);
      const lat = entryToLateral.get(current);
      if (lat) return lat;
      const branch = entryToBranch.get(current);
      if (!branch) return null;
      const spawningTap = declaringTapByBranchKey.get(branch.key);
      if (!spawningTap) return null;
      current = spawningTap.entryId;
    }
    return null;
  }

  // Collect all taps declaring each branch key. Normally 1; >1 = conflict.
  const tapsByBranchKey = new Map<string, (typeof branchTaps)[number][]>();
  for (const tap of branchTaps) {
    const key = branchKey(tap.property.id, tap.lateralId, tap.branchId);
    if (!tapsByBranchKey.has(key)) tapsByBranchKey.set(key, []);
    tapsByBranchKey.get(key)!.push(tap);
  }

  // Build BranchTapRef for each tap (as declaringTap context + later subBranchTap)
  function buildBranchTapRef(tap: (typeof branchTaps)[number]): BranchTapRef | null {
    const parentLat = entryToLateral.get(tap.entryId);
    const parentBr = entryToBranch.get(tap.entryId);
    const parentPropertyId = parentLat?.property.id ?? parentBr?.property.id;
    if (parentPropertyId == null) return null;

    const parentBuilding = parentLat
      ? parentLat.building
      : (declaringTapByBranchKey.get(parentBr!.key)?.building ?? null);

    const chainRoot = findChainRootLateral(tap.entryId);
    const propertyRef = toPropertyRef(tap.property);

    return {
      id: tap.id,
      property: propertyRef,
      building: tap.building,
      branchId: tap.branchId,
      lateralId: tap.lateralId,
      location: tap.location,
      parentInspectionId: tap.entryId,
      parentPropertyId,
      parentBuilding,
      chainRootLateralKey: chainRoot?.key ?? null,
      obligationLevel: tap.branchObligationLevel,
    };
  }

  // Attach declaringTaps to each branch
  for (const [brKey, taps] of tapsByBranchKey) {
    const br = branchMap.get(brKey);
    if (!br) continue;
    const refs = taps.map(buildBranchTapRef).filter((r): r is BranchTapRef => r !== null);
    br.declaringTaps = refs;
    br.obligationLevel = strictestBranchObligation(refs.map((r) => r.obligationLevel));
  }

  // Default obligation for branches with no declaring taps (direct unlinkage)
  for (const br of branchMap.values()) {
    if (br.declaringTaps.length === 0) {
      br.obligationLevel = BranchTapObligationLevel.requested;
    }
  }

  // Propagate obligation to branch segments
  for (const br of branchMap.values()) {
    for (const seg of br.segments) {
      seg.obligationLevel = br.obligationLevel;
    }
  }

  // --- SubBranchTaps (inverse of declaringTaps) ---

  // For each tap, build a BranchTapRef and add it to the parent entity's
  // subBranchTaps[]. Parent entity is the inspection the tap was found on
  // (entryToLateral or entryToBranch).
  for (const tap of branchTaps) {
    const ref = buildBranchTapRef(tap);
    if (!ref) continue;
    const parentLat = entryToLateral.get(tap.entryId);
    if (parentLat) {
      parentLat.subBranchTaps.push(ref);
      continue;
    }
    const parentBr = entryToBranch.get(tap.entryId);
    if (parentBr) {
      parentBr.subBranchTaps.push(ref);
    }
  }

  // --- Emit lateral self-diagnostics ---

  for (const lat of lateralMap.values()) {
    const diagnostics: Diagnostic<LateralDiagnosticKind>[] = [];
    const counts: Partial<Record<LateralDiagnosticKind, number>> = {};

    // Unlinked (0 declaring taps) — always fires regardless of obligation
    if (lat.declaringTaps.length === 0) {
      diagnostics.push(lateralDiagnostic("unlinked", lat.key));
      counts["unlinked"] = 1;
    }

    // Conflicting declarations (>1) — always fires
    if (lat.declaringTaps.length > 1) {
      diagnostics.push(lateralDiagnostic("conflicting_declarations", lat.key));
      counts["conflicting_declarations"] = 1;
    }

    // Endpoint not reached — suppressed for NR laterals
    if (lat.obligationLevel !== TapObligationLevel.nr) {
      const terminals =
        lat.obligationLevel === TapObligationLevel.full ? TERMINAL_TYPES : PL_TERMINAL_TYPES;
      const allEntries = lat.segments.flatMap((s) => s.entries);
      const hasData = allEntries.some((e) => e.elected);
      if (hasData && !reachesAnyTarget(allEntries, AccessPointType.M, terminals)) {
        diagnostics.push(lateralDiagnostic("endpoint_not_reached", lat.key));
        counts["endpoint_not_reached"] = 1;
      }
    }

    lat.diagnostics = diagnostics;
    lat.diagnosticCounts = counts;
  }

  // Derive lateral verdicts
  for (const lat of lateralMap.values()) {
    const verdict = deriveVerdictFromBlockers<import("./types").LateralVerdict>(
      lat.diagnostics,
      lat.segments,
    );
    lat.status = verdict;
    lat.statusDescription = describeStatus(verdict, lat.diagnosticCounts);
  }

  // --- Emit branch self-diagnostics ---

  for (const br of branchMap.values()) {
    const diagnostics: Diagnostic<BranchDiagnosticKind>[] = [];
    const counts: Partial<Record<BranchDiagnosticKind, number>> = {};
    const notRequested = br.obligationLevel === BranchTapObligationLevel.not_requested;

    // Unlinked — three kinds, determined by declaringTaps + chain walk.
    // Always fires regardless of obligation (data integrity).
    if (br.declaringTaps.length === 0) {
      diagnostics.push(branchDiagnostic("unlinked_direct", br.key));
      counts["unlinked_direct"] = 1;
    } else if (br.declaringTaps.length === 1) {
      const tap = br.declaringTaps[0];
      if (tap.chainRootLateralKey === null) {
        // Chain walks but doesn't reach a lateral. Determine which kind:
        // If the immediate parent inspection is itself unlinked, it's
        // transitive; if the chain just never reaches a lateral, it's
        // rootless. Approximation: if immediate parent is a branch with
        // status unlinked or a branch that simply has no declaring tap,
        // it's transitive; otherwise rootless.
        const parentBranch = entryToBranch.get(tap.parentInspectionId);
        if (parentBranch && parentBranch.declaringTaps.length === 0) {
          diagnostics.push(branchDiagnostic("unlinked_transitive", br.key));
          counts["unlinked_transitive"] = 1;
        } else {
          diagnostics.push(branchDiagnostic("unlinked_rootless_chain", br.key));
          counts["unlinked_rootless_chain"] = 1;
        }
      }
    } else {
      // >1 declaring taps
      diagnostics.push(branchDiagnostic("conflicting_declarations", br.key));
      counts["conflicting_declarations"] = 1;
    }

    // Not inspected + endpoint not reached — suppressed for NotRequested
    // (the branch axis) and for NR destinations (the address axis;
    // mirrors how laterals at NR addresses skip the terminal check).
    const destinationObligation =
      obligationByPropertyId.get(br.property.id) ?? TapObligationLevel.full;
    const destinationIsNr = destinationObligation === TapObligationLevel.nr;
    if (!notRequested && !destinationIsNr) {
      const allEntries = br.segments.flatMap((s) => s.entries);
      const hasElected = allEntries.some((e) => e.elected);
      if (!hasElected) {
        // Only emit not_inspected if the branch is expected to exist
        // (has at least one declaring tap — a direct-unlinked branch
        // already surfaced via branch_unlinked_direct).
        if (br.declaringTaps.length > 0) {
          diagnostics.push(branchDiagnostic("not_inspected", br.key));
          counts["not_inspected"] = 1;
        }
      } else {
        // Branch has inspection data; check endpoint reach. Terminal
        // set governed by the destination address's mainline obligation
        // — the work contract for any pipe physically at this address
        // is set by that address's contract, regardless of which
        // property's chain discovered the branch. See spec
        // `addresses-topology-completeness.md` "Branch terminal set:
        // governed by destination address".
        const terminals =
          destinationObligation === TapObligationLevel.pl ? PL_TERMINAL_TYPES : TERMINAL_TYPES;
        if (!reachesAnyTarget(allEntries, AccessPointType.B, terminals)) {
          diagnostics.push(branchDiagnostic("endpoint_not_reached", br.key));
          counts["endpoint_not_reached"] = 1;
        }
      }
    }

    br.diagnostics = diagnostics;
    br.diagnosticCounts = counts;
  }

  // Derive branch verdicts
  for (const br of branchMap.values()) {
    const verdict = deriveVerdictFromBlockers<import("./types").BranchVerdict>(
      br.diagnostics,
      br.segments,
    );
    br.status = verdict;
    br.statusDescription = describeStatus(verdict, br.diagnosticCounts);
  }

  // --- Sort segments + subBranchTaps for stable output ---

  for (const lat of lateralMap.values()) {
    lat.segments.sort((a, b) => a.key.localeCompare(b.key));
    lat.subBranchTaps.sort((a, b) =>
      a.branchId.localeCompare(b.branchId, undefined, { numeric: true }),
    );
  }
  for (const br of branchMap.values()) {
    br.segments.sort((a, b) => a.key.localeCompare(b.key));
    br.subBranchTaps.sort((a, b) =>
      a.branchId.localeCompare(b.branchId, undefined, { numeric: true }),
    );
  }

  return { laterals: lateralMap, branches: branchMap };
}
