/**
 * Action Items derivation — synthesis layer entry points.
 *
 * Pure functions. Same input → same output. No DB access. Suitable for
 * memoization on the server.
 *
 * Spec: `docs/pipe-tree/action-items.md` synthesis rules S1–S5.
 */

import type {
  AddressDiagnosticKind,
  AddressStatus,
  BranchStatus,
  Diagnostic,
  DiagnosticTarget,
  LateralStatus,
  MainlineSegmentStatus,
} from "@/lib/infrastructure/pipe-tree";
import type { ActionItem, ActionItemSeverity, ActionTarget, SuggestedAction } from "./types";

// ============================================================================
// Public entry points
// ============================================================================

/**
 * Derive PM action items for one address. See spec rules S1–S4.
 *
 * Order of items in the returned array:
 * 1. Blockers first (severity: blocker), then errors, then warnings, then info.
 * 2. Within severity, kinds in spec-defined priority (conflicts before unlinked,
 *    etc.).
 * 3. Stable secondary sort by id for deterministic output across reads.
 */
export function deriveAddressActionItems(addr: AddressStatus): ActionItem[] {
  const items: ActionItem[] = [];

  // Step 1 — data-integrity blockers
  items.push(...deriveConflictingItems(addr));
  items.push(...deriveUnlinkedLateralItems(addr));
  items.push(...deriveUnlinkedBranchItems(addr));

  // Step 2 — inspection completion
  items.push(...deriveLateralNotInspectedItems(addr));
  items.push(...deriveBranchNotInspectedItems(addr));

  // Step 3 — reach failures (consolidated across Rule 1 + Rule 2)
  const reachItems = deriveReachFailureItems(addr);
  items.push(...reachItems.lateralItems);
  items.push(...reachItems.branchItems);
  items.push(...reachItems.standaloneBuildingItems);

  // Step 4 — PM review
  items.push(...derivePmReviewItems(addr, reachItems.consumedPendingTargets));

  // Step 5 — wire blockedBy edges + sort
  resolveBlockedBy(items);
  items.sort(actionItemCompare);

  return items;
}

/**
 * Derive PM action items for one mainline segment. See spec rule S5.
 */
export function deriveMainlineSegmentActionItems(seg: MainlineSegmentStatus): ActionItem[] {
  const diagnosticEntries: Diagnostic<string>[] = seg.diagnostics;
  if (diagnosticEntries.length === 0) return [];

  const target: ActionTarget = {
    scope: "segment",
    id: seg.key,
    label: mainlineSegmentLabel(seg),
  };
  const item: ActionItem = {
    id: `mainline:${seg.key}`,
    kind: "mainline_segment_needs_attention",
    title: titleForMainlineSegment(seg),
    severity: severityForMainlineSegment(seg),
    targets: [target],
    blockedBy: [],
    suggestedActions: [],
    derivedFrom: diagnosticEntries.map((d) => ({
      diagnosticKind: `mainline_segment_${d.kind}`,
      target: d.target,
    })),
  };
  return [item];
}

// ============================================================================
// Step 1 — data-integrity blockers (S1.1, S1.2, S1.3)
// ============================================================================

function deriveConflictingItems(addr: AddressStatus): ActionItem[] {
  const items: ActionItem[] = [];

  // Lateral conflicts
  for (const lat of addr.laterals) {
    const conflict = lat.diagnostics.find((d) => d.kind === "conflicting_declarations");
    if (!conflict) continue;
    const target: ActionTarget = lateralTarget(lat);
    items.push({
      id: `conflict:lateral:${lat.key}`,
      kind: "resolve_conflicting_declarations",
      title: `Resolve conflicting declarations on ${lat.lateralId}`,
      description: `${lat.declaringTaps.length} mainline taps declare this lateral. PM rejects the incorrect tap(s) — winning tap stays.`,
      severity: "blocker",
      targets: [target],
      blockedBy: [],
      suggestedActions: lat.declaringTaps.map((tap) => ({
        label: `Reject tap from segment ${tap.parentMainlineSegmentKey}`,
        verb: "reject" as const,
        target: {
          scope: "entry" as const,
          id: tap.parentMainlineEntryId,
          label: `Mainline entry #${tap.parentMainlineEntryId}`,
        },
        endpoint: null,
        confirmation:
          "Reject this tap declaration? The winning tap will remain; if zero remain, the lateral becomes unlinked.",
      })),
      derivedFrom: [
        {
          diagnosticKind: `lateral_${conflict.kind}`,
          target: conflict.target,
        },
      ],
    });
  }

  // Branch conflicts
  for (const br of addr.branches) {
    const conflict = br.diagnostics.find((d) => d.kind === "conflicting_declarations");
    if (!conflict) continue;
    const target: ActionTarget = branchTarget(br);
    items.push({
      id: `conflict:branch:${br.key}`,
      kind: "resolve_conflicting_declarations",
      title: `Resolve conflicting declarations on branch ${br.branchId}`,
      description: `${br.declaringTaps.length} parent taps declare this branch. PM rejects the incorrect tap(s).`,
      severity: "blocker",
      targets: [target],
      blockedBy: [],
      suggestedActions: br.declaringTaps.map((tap) => ({
        label: `Reject tap from inspection #${tap.parentInspectionId}`,
        verb: "reject" as const,
        target: {
          scope: "entry" as const,
          id: tap.parentInspectionId,
          label: `Inspection #${tap.parentInspectionId}`,
        },
        endpoint: null,
        confirmation: "Reject this tap declaration? Rejected tap's inspection becomes unlinked.",
      })),
      derivedFrom: [
        {
          diagnosticKind: `branch_${conflict.kind}`,
          target: conflict.target,
        },
      ],
    });
  }

  return items;
}

function deriveUnlinkedLateralItems(addr: AddressStatus): ActionItem[] {
  const items: ActionItem[] = [];
  for (const lat of addr.laterals) {
    const unlinked = lat.diagnostics.find((d) => d.kind === "unlinked");
    if (!unlinked) continue;
    items.push({
      id: `unlinked:lateral:${lat.key}`,
      kind: "resolve_unlinked_lateral",
      title: `${lat.lateralId} is unlinked — no mainline tap declares it`,
      description:
        "A lateral inspection exists at this lateralId, but no mainline-tap row declares it. " +
        "Either the operator missed adding a tap during the mainline inspection, the lateral " +
        "taps off an out-of-scope main, or the mainline needs to be re-run.",
      severity: "blocker",
      targets: [lateralTarget(lat)],
      blockedBy: [],
      suggestedActions: [
        {
          label: "Edit mainline entry to add tap",
          verb: "edit",
          target: lateralTarget(lat),
          endpoint: null,
        },
        {
          label: "Accept the orphan",
          verb: "accept",
          target: lateralTarget(lat),
          endpoint: null,
          confirmation:
            "Accept this lateral as an orphan? It will be treated as complete despite no declaring mainline tap.",
        },
      ],
      derivedFrom: [{ diagnosticKind: "lateral_unlinked", target: unlinked.target }],
    });
  }
  return items;
}

function deriveUnlinkedBranchItems(addr: AddressStatus): ActionItem[] {
  const items: ActionItem[] = [];
  for (const br of addr.branches) {
    const directUnlinked = br.diagnostics.find((d) => d.kind === "unlinked_direct");
    const transitiveUnlinked = br.diagnostics.find((d) => d.kind === "unlinked_transitive");
    const rootlessChain = br.diagnostics.find((d) => d.kind === "unlinked_rootless_chain");
    if (!directUnlinked && !transitiveUnlinked && !rootlessChain) continue;

    const target = branchTarget(br);
    const derivedFrom: ActionItem["derivedFrom"] = [];
    let title: string;
    let description: string;
    let suggestedActions: SuggestedAction[];

    if (directUnlinked) {
      title = `Branch ${br.branchId} is unlinked — no parent declares it`;
      description =
        "No tap anywhere declares this branch's triple. Add a tap on a parent inspection (lateral or branch), or accept the orphan.";
      suggestedActions = [
        { label: "Edit a parent inspection to add tap", verb: "edit", target, endpoint: null },
        { label: "Accept the orphan", verb: "accept", target, endpoint: null },
        { label: "Re-inspect parent", verb: "reinspect", target, endpoint: null },
      ];
      derivedFrom.push({ diagnosticKind: "branch_unlinked_direct", target: directUnlinked.target });
    } else if (rootlessChain) {
      title = `Branch ${br.branchId} chain is rootless — never reaches a lateral`;
      description =
        "The chain walks up through declaring taps but never terminates at a lateral. Add a mainline-tap declaration on the chain's topmost node, re-inspect the root, or accept one of the chain nodes as an orphan.";
      suggestedActions = [
        { label: "Edit topmost node to add tap", verb: "edit", target, endpoint: null },
        { label: "Re-inspect chain root", verb: "reinspect", target, endpoint: null },
        { label: "Accept chain node as orphan", verb: "accept", target, endpoint: null },
      ];
      derivedFrom.push({
        diagnosticKind: "branch_unlinked_rootless_chain",
        target: rootlessChain.target,
      });
    } else {
      // transitive
      title = `Branch ${br.branchId} is unlinked via parent`;
      description =
        "The parent inspection that declares this branch is itself unlinked. Resolving the parent's unlinkage will re-derive this branch's status on the next read.";
      suggestedActions = [
        // Action target points at parent — but synthesis layer doesn't know parent's identity here without more context.
        // Mark as advisory until parent's resolve item is wired via blockedBy.
      ];
      if (transitiveUnlinked) {
        derivedFrom.push({
          diagnosticKind: "branch_unlinked_transitive",
          target: transitiveUnlinked.target,
        });
      }
    }

    items.push({
      id: `unlinked:branch:${br.key}`,
      kind: "resolve_unlinked_branch",
      title,
      description,
      severity: "blocker",
      targets: [target],
      blockedBy: [],
      suggestedActions,
      derivedFrom,
    });
  }
  return items;
}

// ============================================================================
// Step 2 — inspection completion (S2.1, S2.2, S2.3)
// ============================================================================

function deriveLateralNotInspectedItems(addr: AddressStatus): ActionItem[] {
  const items: ActionItem[] = [];
  for (const d of addr.diagnostics) {
    if (d.kind !== "lateral_not_inspected") continue;
    if (d.target.scope !== "tap-declared-lateral") continue;
    items.push({
      id: `not-inspected:lateral:${d.target.propertyId}|${d.target.lateralId}`,
      kind: "lateral_needs_inspection",
      title: `${d.target.lateralId} declared by mainline but never inspected`,
      severity: "error",
      targets: [
        {
          scope: "lateral",
          id: `${d.target.propertyId}|${d.target.lateralId}`,
          label: d.target.lateralId,
        },
      ],
      blockedBy: [],
      suggestedActions: [
        {
          label: `Re-inspect ${d.target.lateralId}`,
          verb: "reinspect",
          target: {
            scope: "lateral",
            id: `${d.target.propertyId}|${d.target.lateralId}`,
            label: d.target.lateralId,
          },
          endpoint: null,
        },
      ],
      derivedFrom: [{ diagnosticKind: "lateral_not_inspected", target: d.target }],
    });
  }
  return items;
}

function deriveBranchNotInspectedItems(addr: AddressStatus): ActionItem[] {
  const items: ActionItem[] = [];
  for (const br of addr.branches) {
    const d = br.diagnostics.find((x) => x.kind === "not_inspected");
    if (!d) continue;
    items.push({
      id: `not-inspected:branch:${br.key}`,
      kind: "branch_needs_inspection",
      title: `Branch ${br.branchId} declared by parent tap but never inspected`,
      severity: "error",
      targets: [branchTarget(br)],
      blockedBy: [],
      suggestedActions: [
        {
          label: `Re-inspect branch ${br.branchId}`,
          verb: "reinspect",
          target: branchTarget(br),
          endpoint: null,
        },
      ],
      derivedFrom: [{ diagnosticKind: "branch_not_inspected", target: d.target }],
    });
  }
  return items;
}

// ============================================================================
// Step 3 — reach-failure consolidation (S3.1, S3.2, S3.3)
// ============================================================================

interface ReachFailureSet {
  lateralItems: ActionItem[];
  branchItems: ActionItem[];
  standaloneBuildingItems: ActionItem[];
  /** Pending-review diagnostic targets that got consumed into a reach
   *  item via segment_edge_blocked_by_pending_review. PM-review items
   *  in step 4 skip these to avoid duplication. */
  consumedPendingTargets: Set<string>;
}

function deriveReachFailureItems(addr: AddressStatus): ReachFailureSet {
  const lateralItems: ActionItem[] = [];
  const branchItems: ActionItem[] = [];
  const standaloneBuildingItems: ActionItem[] = [];
  const consumedPendingTargets = new Set<string>();

  // Track which buildings get consolidated into a lateral item — leftover
  // building diagnostics become standalone `building_unreachable` items.
  const consumedBuildingNames = new Set<string | null>();

  // S3.1 — per-lateral reach failure consolidation
  for (const lat of addr.laterals) {
    const endpointDiag = lat.diagnostics.find((d) => d.kind === "endpoint_not_reached");
    const segmentDiags = lat.segments.flatMap((seg) =>
      seg.diagnostics.filter(
        (d) =>
          d.kind === "all_attempts_failed" ||
          d.kind === "unpaired_continuation" ||
          d.kind === "edge_blocked_by_pending_review",
      ),
    );
    // Buildings this lateral serves that fail Rule 1
    const buildingFailures = addr.diagnostics.filter(
      (d) =>
        d.kind === "building_foundation_not_reached" &&
        d.target.scope === "building" &&
        lateralServesBuilding(lat, d.target.name),
    );

    if (!endpointDiag && segmentDiags.length === 0 && buildingFailures.length === 0) continue;

    // Mark consumed building names so they don't standalone
    for (const bd of buildingFailures) {
      if (bd.target.scope === "building") consumedBuildingNames.add(bd.target.name);
    }
    // Mark consumed pending targets
    for (const sd of segmentDiags) {
      if (sd.kind === "edge_blocked_by_pending_review") {
        consumedPendingTargets.add(diagnosticTargetKey(sd.target));
      }
    }

    const targets: ActionTarget[] = [lateralTarget(lat)];
    for (const bd of buildingFailures) {
      if (bd.target.scope === "building") {
        targets.push({
          scope: "building",
          id: `${addr.property.id}|${bd.target.name ?? "default"}`,
          label: bd.target.name ?? "default building",
        });
      }
    }

    const derivedFrom: ActionItem["derivedFrom"] = [];
    if (endpointDiag) {
      derivedFrom.push({
        diagnosticKind: "lateral_endpoint_not_reached",
        target: endpointDiag.target,
      });
    }
    for (const sd of segmentDiags) {
      derivedFrom.push({ diagnosticKind: `lateral_segment_${sd.kind}`, target: sd.target });
    }
    for (const bd of buildingFailures) {
      derivedFrom.push({ diagnosticKind: "building_foundation_not_reached", target: bd.target });
    }

    const hasPending = segmentDiags.some((d) => d.kind === "edge_blocked_by_pending_review");
    const severity: ActionItemSeverity = hasPending ? "warning" : "error";
    const title = titleForLateralReachFailure(
      lat,
      endpointDiag != null,
      buildingFailures.length,
      segmentDiags,
    );

    lateralItems.push({
      id: `reach:lateral:${lat.key}`,
      kind: "lateral_reach_failure",
      title,
      severity,
      targets,
      blockedBy: [],
      suggestedActions: lateralReachActions(lat, buildingFailures.length > 0),
      derivedFrom,
    });
  }

  // S3.2 — per-branch reach failure consolidation
  for (const br of addr.branches) {
    const endpointDiag = br.diagnostics.find((d) => d.kind === "endpoint_not_reached");
    const segmentDiags = br.segments.flatMap((seg) =>
      seg.diagnostics.filter(
        (d) =>
          d.kind === "all_attempts_failed" ||
          d.kind === "unpaired_continuation" ||
          d.kind === "edge_blocked_by_pending_review",
      ),
    );
    if (!endpointDiag && segmentDiags.length === 0) continue;

    for (const sd of segmentDiags) {
      if (sd.kind === "edge_blocked_by_pending_review") {
        consumedPendingTargets.add(diagnosticTargetKey(sd.target));
      }
    }

    const derivedFrom: ActionItem["derivedFrom"] = [];
    if (endpointDiag) {
      derivedFrom.push({
        diagnosticKind: "branch_endpoint_not_reached",
        target: endpointDiag.target,
      });
    }
    for (const sd of segmentDiags) {
      derivedFrom.push({ diagnosticKind: `branch_segment_${sd.kind}`, target: sd.target });
    }

    const hasPending = segmentDiags.some((d) => d.kind === "edge_blocked_by_pending_review");
    branchItems.push({
      id: `reach:branch:${br.key}`,
      kind: "branch_reach_failure",
      title: `Branch ${br.branchId} didn't reach a terminal`,
      severity: hasPending ? "warning" : "error",
      targets: [branchTarget(br)],
      blockedBy: [],
      suggestedActions: [
        {
          label: `Re-inspect branch ${br.branchId}`,
          verb: "reinspect",
          target: branchTarget(br),
          endpoint: null,
        },
        {
          label: "Accept the endpoint as valid",
          verb: "accept",
          target: branchTarget(br),
          endpoint: null,
        },
      ],
      derivedFrom,
    });
  }

  // S3.3 — standalone building unreachability (buildings not consumed above)
  for (const d of addr.diagnostics) {
    if (d.kind !== "building_foundation_not_reached") continue;
    if (d.target.scope !== "building") continue;
    if (consumedBuildingNames.has(d.target.name)) continue;
    standaloneBuildingItems.push({
      id: `building-unreachable:${addr.property.id}|${d.target.name ?? "default"}`,
      kind: "building_unreachable",
      title: `${d.target.name ?? "Default building"} has no foundation reach`,
      description:
        "No lateral or branch serving this building reaches its foundation (F). The lateral(s) " +
        "serving it may have reached other terminals but missed this building's F path.",
      severity: "error",
      targets: [
        {
          scope: "building",
          id: `${addr.property.id}|${d.target.name ?? "default"}`,
          label: d.target.name ?? "default building",
        },
      ],
      blockedBy: [],
      suggestedActions: [
        {
          label: "Re-inspect serving laterals",
          verb: "reinspect",
          target: { scope: "address", id: addr.property.id, label: addressLabel(addr) },
          endpoint: null,
        },
        {
          label: "Remove building tag if over-applied",
          verb: "remove-tag",
          target: {
            scope: "building",
            id: `${addr.property.id}|${d.target.name ?? "default"}`,
            label: d.target.name ?? "default building",
          },
          endpoint: null,
        },
      ],
      derivedFrom: [{ diagnosticKind: "building_foundation_not_reached", target: d.target }],
    });
  }

  return { lateralItems, branchItems, standaloneBuildingItems, consumedPendingTargets };
}

// ============================================================================
// Step 4 — PM review items (S4.1)
// ============================================================================

function derivePmReviewItems(
  addr: AddressStatus,
  consumedPendingTargets: Set<string>,
): ActionItem[] {
  const items: ActionItem[] = [];
  for (const d of addr.diagnostics) {
    if (d.kind !== "entry_pending_review") continue;
    // If this pending target was consumed into a reach item (via segment_edge_blocked),
    // skip — already represented as part of that reach item.
    if (consumedPendingTargets.has(diagnosticTargetKey(d.target))) continue;
    if (d.target.scope !== "entry") continue;
    items.push({
      id: `pm-review:entry:${d.target.entryId}`,
      kind: "pm_review_entry",
      title: `PM review needed on entry #${d.target.entryId}`,
      description:
        "Operator marked this entry as questionable. PM accepts (trust the run), rejects (crew re-inspects), or flags (defer).",
      severity: "warning",
      targets: [{ scope: "entry", id: d.target.entryId, label: `Entry #${d.target.entryId}` }],
      blockedBy: [],
      suggestedActions: [
        {
          label: "Accept",
          verb: "accept",
          target: { scope: "entry", id: d.target.entryId, label: `Entry #${d.target.entryId}` },
          endpoint: `/api/entries/${d.target.entryId}/accept`,
        },
        {
          label: "Reject",
          verb: "reject",
          target: { scope: "entry", id: d.target.entryId, label: `Entry #${d.target.entryId}` },
          endpoint: `/api/entries/${d.target.entryId}/qc`,
          confirmation: "Reject this entry? The crew will need to re-inspect.",
        },
        {
          label: "Flag",
          verb: "flag",
          target: { scope: "entry", id: d.target.entryId, label: `Entry #${d.target.entryId}` },
          endpoint: `/api/entries/${d.target.entryId}/qc`,
        },
      ],
      derivedFrom: [{ diagnosticKind: "entry_pending_review", target: d.target }],
    });
  }
  return items;
}

// ============================================================================
// Step 5 — blockedBy resolution + sort
// ============================================================================

/**
 * Wire `blockedBy` edges between items. Per spec:
 * - `resolve_conflicting_declarations` on lateral L1 → blocks reach + branch
 *   items targeting L1 or branches chain-rooted at L1 (chain-root info isn't
 *   in scope here, so we conservatively block reach failures targeting the
 *   same lateral).
 * - `resolve_unlinked_lateral` on L1 → blocks reach failures on L1.
 * - `resolve_unlinked_branch` (transitive) on B → blocks the parent's
 *   resolve-unlinked item (when identifiable).
 */
function resolveBlockedBy(items: ActionItem[]): void {
  const blockerByLateralKey = new Map<string, string>(); // lateralKey → blocker item id
  for (const item of items) {
    if (
      item.kind === "resolve_conflicting_declarations" ||
      item.kind === "resolve_unlinked_lateral"
    ) {
      const lat = item.targets.find((t) => t.scope === "lateral");
      if (lat) blockerByLateralKey.set(String(lat.id), item.id);
    }
  }

  for (const item of items) {
    // Skip blockers themselves
    if (item.kind === "resolve_conflicting_declarations") continue;
    if (item.kind === "resolve_unlinked_lateral") continue;

    // Reach failures on a lateral are blocked by that lateral's conflict / unlinked items
    if (item.kind === "lateral_reach_failure") {
      const lat = item.targets.find((t) => t.scope === "lateral");
      if (!lat) continue;
      const blocker = blockerByLateralKey.get(String(lat.id));
      if (blocker) item.blockedBy.push(blocker);
    }
  }
}

function actionItemCompare(a: ActionItem, b: ActionItem): number {
  const sevPriority: Record<ActionItemSeverity, number> = {
    blocker: 0,
    error: 1,
    warning: 2,
    info: 3,
  };
  const sa = sevPriority[a.severity];
  const sb = sevPriority[b.severity];
  if (sa !== sb) return sa - sb;
  return a.id.localeCompare(b.id);
}

// ============================================================================
// Helpers
// ============================================================================

function lateralTarget(lat: LateralStatus): ActionTarget {
  return {
    scope: "lateral",
    id: lat.key,
    label: lat.lateralId + (lat.building ? ` (${lat.building})` : ""),
  };
}

function branchTarget(br: BranchStatus): ActionTarget {
  return { scope: "branch", id: br.key, label: `B${br.branchId}` };
}

function addressLabel(addr: AddressStatus): string {
  return `${addr.property.houseNumber} ${addr.property.streetName}`;
}

function lateralServesBuilding(lat: LateralStatus, buildingName: string | null): boolean {
  // Local lateral: matches if lateral's own building tag matches
  return normalizeBuilding(lat.building) === normalizeBuilding(buildingName);
}

function normalizeBuilding(b: string | null): string | null {
  if (b === null) return null;
  const trimmed = b.trim();
  return trimmed === "" ? null : trimmed;
}

function diagnosticTargetKey(target: DiagnosticTarget): string {
  // Deterministic stringification for set membership
  return JSON.stringify(target);
}

function titleForLateralReachFailure(
  lat: LateralStatus,
  hasEndpointDiag: boolean,
  buildingFailureCount: number,
  segmentDiags: Diagnostic<string>[],
): string {
  const hasUnpaired = segmentDiags.some((d) => d.kind === "unpaired_continuation");
  const hasFailed = segmentDiags.some((d) => d.kind === "all_attempts_failed");
  const hasPending = segmentDiags.some((d) => d.kind === "edge_blocked_by_pending_review");

  if (hasPending && !hasEndpointDiag && buildingFailureCount === 0) {
    return `${lat.lateralId} blocked on PM review of a pending entry`;
  }
  if (hasUnpaired && !hasEndpointDiag) {
    return `${lat.lateralId} has an unpaired continuation`;
  }
  if (hasFailed && !hasEndpointDiag) {
    return `${lat.lateralId} segment attempts all failed`;
  }
  if (hasEndpointDiag && buildingFailureCount > 0) {
    if (buildingFailureCount === 1) {
      return `${lat.lateralId} didn't reach F`;
    }
    return `${lat.lateralId} didn't reach F — ${buildingFailureCount} buildings affected`;
  }
  if (buildingFailureCount > 0 && !hasEndpointDiag) {
    // CAP-divergence case: lateral hit terminal but building has no F
    return `${lat.lateralId} reached a terminal but ${buildingFailureCount > 1 ? `${buildingFailureCount} buildings have` : "the building has"} no F path`;
  }
  // Endpoint-only at PL obligation, or other
  return `${lat.lateralId} didn't reach a terminal`;
}

function lateralReachActions(lat: LateralStatus, hasBuildingFailures: boolean): SuggestedAction[] {
  const target = lateralTarget(lat);
  const actions: SuggestedAction[] = [
    { label: `Re-inspect ${lat.lateralId}`, verb: "reinspect", target, endpoint: null },
    { label: "Accept the endpoint as valid", verb: "accept", target, endpoint: null },
  ];
  if (hasBuildingFailures) {
    actions.push({
      label: "Remove building tag if over-applied",
      verb: "remove-tag",
      target,
      endpoint: null,
      confirmation:
        "Remove the building tag from this lateral? Use this when the lateral doesn't actually serve a structure with plumbing.",
    });
  }
  return actions;
}

function mainlineSegmentLabel(seg: MainlineSegmentStatus): string {
  return `${seg.fromType} ${seg.fromId} → ${seg.toType} ${seg.toId}`;
}

function titleForMainlineSegment(seg: MainlineSegmentStatus): string {
  const kinds = seg.diagnostics.map((d) => d.kind);
  if (kinds.includes("all_attempts_failed")) {
    return `Mainline segment attempts failed`;
  }
  if (kinds.includes("edge_blocked_by_pending_review")) {
    return `Mainline segment blocked on PM review`;
  }
  if (kinds.includes("unpaired_continuation")) {
    return `Mainline segment has unpaired continuation`;
  }
  if (kinds.includes("not_inspected")) {
    return `Mainline segment not inspected`;
  }
  return `Mainline segment needs attention`;
}

function severityForMainlineSegment(seg: MainlineSegmentStatus): ActionItemSeverity {
  const hasPending = seg.diagnostics.some((d) => d.kind === "edge_blocked_by_pending_review");
  return hasPending ? "warning" : "error";
}

// ============================================================================
// Re-exports
// ============================================================================

export type {
  ActionItem,
  ActionItemKind,
  ActionItemSeverity,
  ActionTarget,
  ActionVerb,
  AddressActionBundle,
  SuggestedAction,
} from "./types";

// Internal helper used by AddressDiagnosticKind narrowing inside derive logic
type _UseAddressDiagnosticKind = AddressDiagnosticKind;
