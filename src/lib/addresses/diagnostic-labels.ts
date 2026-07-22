import type {
  AddressDiagnosticKind,
  DiagnosticSeverity,
  DiagnosticResolver,
  DiagnosticOwnership,
  MainlineSegmentDiagnosticKind,
} from "@/lib/infrastructure/pipe-tree";

/**
 * Client-safe label maps for pipe-tree diagnostics — rendered by the
 * Mainline and Addresses tabs (row chips) and the address-detail
 * Issues section. Single source of truth so PMs see identical phrasing
 * across surfaces.
 */

export const ADDRESS_DIAGNOSTIC_KIND_LABEL: Record<AddressDiagnosticKind, string> = {
  lateral_segment_not_inspected: "Lateral segment not inspected",
  lateral_segment_unpaired_continuation: "Lateral unpaired continuation",
  lateral_segment_all_attempts_failed: "Lateral attempts failed",
  lateral_segment_edge_blocked_by_pending_review: "Lateral pending review",
  branch_segment_not_inspected: "Branch segment not inspected",
  branch_segment_unpaired_continuation: "Branch unpaired continuation",
  branch_segment_all_attempts_failed: "Branch attempts failed",
  branch_segment_edge_blocked_by_pending_review: "Branch pending review",
  lateral_endpoint_not_reached: "Lateral endpoint not reached",
  lateral_unlinked: "Lateral unlinked",
  lateral_conflicting_declarations: "Conflicting lateral declarations",
  lateral_not_inspected: "Lateral not inspected",
  branch_not_inspected: "Branch not inspected",
  branch_endpoint_not_reached: "Branch endpoint not reached",
  branch_unlinked_direct: "Branch unlinked",
  branch_unlinked_transitive: "Branch chain broken",
  branch_unlinked_rootless_chain: "Branch chain rootless",
  branch_conflicting_declarations: "Conflicting branch declarations",
  building_foundation_not_reached: "Foundation not reached",
  entry_pending_review: "Entry pending review",
};

export const MAINLINE_SEGMENT_DIAGNOSTIC_KIND_LABEL: Record<MainlineSegmentDiagnosticKind, string> =
  {
    not_inspected: "Not inspected",
    unpaired_continuation: "Unpaired continuation",
    all_attempts_failed: "All attempts failed",
    edge_blocked_by_pending_review: "Pending review",
  };

/** Severity-indicator colors. */
export const SEVERITY_CLASSES: Record<DiagnosticSeverity, { dot: string; text: string }> = {
  error: { dot: "bg-red-500", text: "text-red-700" },
  warning: { dot: "bg-amber-500", text: "text-amber-700" },
  info: { dot: "bg-blue-500", text: "text-blue-700" },
};

/** Who clears the diagnostic (operator edits vs PM review vs system). */
export const RESOLVER_LABEL: Record<DiagnosticResolver, string> = {
  operator: "Operator",
  pm: "PM",
  auto: "Auto",
};

/** Ownership badge styling for address-flat diagnostics. `local` = this
 *  address's own entity; `inbound`/`outbound`/`tap-declared` = cross-
 *  address diagnostic that surfaces here because this address is on
 *  one end of the relationship. */
export const OWNERSHIP_LABEL: Record<DiagnosticOwnership, string> = {
  local: "This address",
  inbound: "Inbound",
  outbound: "Outbound",
  "tap-declared": "Tap-declared",
};

// ============================================================================
// PM-action-equivalence groups — list-view chip collapse
// ============================================================================
// Six groups that collapse the granular kind taxonomy for row chips and
// header rollups. Mirrors `pm-review-process.md` resolution table — kinds
// that share a primary PM action sit in the same group. Used on the
// project detail page (Addresses tab + Mainline tab) to keep row scan
// density manageable. The address-detail Issues section does NOT collapse —
// it renders each Diagnostic individually with full context.
//
// Spec: `docs/pipe-tree/project-detail-page.md` "Diagnostic chip collapse".

export type DiagnosticGroup =
  | "conflicting"
  | "unlinked"
  | "reach_failure"
  | "continuation_issue"
  | "not_inspected"
  | "pending_review";

export const DIAGNOSTIC_GROUP_LABEL: Record<DiagnosticGroup, string> = {
  conflicting: "Conflicting",
  unlinked: "Unlinked",
  reach_failure: "Reach failure",
  continuation_issue: "Continuation issue",
  not_inspected: "Not inspected",
  pending_review: "Pending review",
};

/** Display order — severity priority first, pending review last. Both row
 *  chip strips and the header rollup iterate in this order. */
export const DIAGNOSTIC_GROUP_ORDER: DiagnosticGroup[] = [
  "conflicting",
  "unlinked",
  "reach_failure",
  "continuation_issue",
  "not_inspected",
  "pending_review",
];

/** Worst-of severity per group. Used to color the chip's leading dot. */
export const DIAGNOSTIC_GROUP_SEVERITY: Record<DiagnosticGroup, DiagnosticSeverity> = {
  conflicting: "error",
  unlinked: "error",
  reach_failure: "error",
  continuation_issue: "error",
  not_inspected: "error",
  pending_review: "error", // entry_pending_review is error; manhole_review_pending is warning (when added)
};

/** Address-flat kind → group. Every AddressDiagnosticKind maps to exactly
 *  one group. Compile-time complete (Record type catches missing kinds). */
export const ADDRESS_KIND_TO_GROUP: Record<AddressDiagnosticKind, DiagnosticGroup> = {
  lateral_conflicting_declarations: "conflicting",
  branch_conflicting_declarations: "conflicting",
  lateral_unlinked: "unlinked",
  branch_unlinked_direct: "unlinked",
  branch_unlinked_transitive: "unlinked",
  branch_unlinked_rootless_chain: "unlinked",
  lateral_endpoint_not_reached: "reach_failure",
  branch_endpoint_not_reached: "reach_failure",
  building_foundation_not_reached: "reach_failure",
  lateral_segment_all_attempts_failed: "reach_failure",
  branch_segment_all_attempts_failed: "reach_failure",
  lateral_segment_unpaired_continuation: "continuation_issue",
  branch_segment_unpaired_continuation: "continuation_issue",
  lateral_not_inspected: "not_inspected",
  branch_not_inspected: "not_inspected",
  lateral_segment_not_inspected: "not_inspected",
  branch_segment_not_inspected: "not_inspected",
  entry_pending_review: "pending_review",
  lateral_segment_edge_blocked_by_pending_review: "pending_review",
  branch_segment_edge_blocked_by_pending_review: "pending_review",
};

/** Mainline-segment kind → group. Same six-group taxonomy, scoped to the
 *  four kinds that mainline segments can emit. */
export const MAINLINE_SEGMENT_KIND_TO_GROUP: Record<
  MainlineSegmentDiagnosticKind,
  DiagnosticGroup
> = {
  not_inspected: "not_inspected",
  unpaired_continuation: "continuation_issue",
  all_attempts_failed: "reach_failure",
  edge_blocked_by_pending_review: "pending_review",
};

/** Roll a `Partial<Record<K, number>>` of per-kind counts into per-group
 *  counts for chip rendering. Returns groups in `DIAGNOSTIC_GROUP_ORDER`,
 *  filtering out zero-count groups. Each entry includes the underlying
 *  kinds + counts so chip tooltips can enumerate them. */
export function rollupKindsByGroup<K extends string>(
  counts: Partial<Record<K, number>>,
  kindToGroup: Record<K, DiagnosticGroup>,
): Array<{
  group: DiagnosticGroup;
  total: number;
  kinds: Array<{ kind: K; count: number }>;
}> {
  const buckets = new Map<
    DiagnosticGroup,
    { total: number; kinds: Array<{ kind: K; count: number }> }
  >();
  for (const [kind, count] of Object.entries(counts) as [K, number | undefined][]) {
    if (!count) continue;
    const group = kindToGroup[kind];
    const bucket = buckets.get(group) ?? { total: 0, kinds: [] };
    bucket.total += count;
    bucket.kinds.push({ kind, count });
    buckets.set(group, bucket);
  }
  return DIAGNOSTIC_GROUP_ORDER.flatMap((group) => {
    const bucket = buckets.get(group);
    if (!bucket) return [];
    return [{ group, total: bucket.total, kinds: bucket.kinds }];
  });
}
