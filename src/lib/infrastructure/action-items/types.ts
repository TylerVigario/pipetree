/**
 * Action Items — synthesis layer primitive.
 *
 * Pure transform from query-layer `Status<V, K>` outputs into PM-actionable
 * units. PM-facing surfaces (project detail page, address detail page,
 * mainline tab) consume `ActionItem[]`; audit / drill-in surfaces continue
 * to consume raw `Status<V, K>`.
 *
 * Spec: `docs/pipe-tree/action-items.md`.
 */

import type { DiagnosticTarget } from "@/lib/infrastructure/pipe-tree";

/**
 * The set of PM-action-oriented kinds the synthesis layer emits. Smaller
 * than `AddressDiagnosticKind` (20 kinds) — collapsing diagnostic
 * granularity into action granularity is the layer's whole job. See
 * `action-items.md` "ActionItemKind enum".
 */
export type ActionItemKind =
  // Data-integrity blockers — must resolve before any other action makes sense
  | "resolve_conflicting_declarations"
  | "resolve_unlinked_lateral"
  | "resolve_unlinked_branch"
  // Inspection completion — the operator has work to do
  | "lateral_needs_inspection"
  | "branch_needs_inspection"
  | "segment_needs_inspection"
  // Reach failures — collapsed across Rule 1 + Rule 2 when same physical event
  | "lateral_reach_failure"
  | "branch_reach_failure"
  | "building_unreachable"
  // PM review — pending entries blocking edges
  | "pm_review_entry"
  // Mainline-side
  | "mainline_segment_needs_attention";

export type ActionItemSeverity = "blocker" | "error" | "warning" | "info";

export type ActionTargetScope = "address" | "building" | "lateral" | "branch" | "segment" | "entry";

/**
 * Where the action applies. One ActionItem can carry multiple targets when
 * they describe the same physical issue at multiple scopes (e.g. a lateral
 * reach failure also targets the building it serves).
 */
export interface ActionTarget {
  scope: ActionTargetScope;
  /** Entity identifier — `lateralKey` for laterals, `branchKey` for
   *  branches, `entryId` for entries, etc. Same scheme the diagnostics use. */
  id: string | number;
  /** Display label for the target — "L1", "Building B", "Entry from Apr 13". */
  label: string;
}

/** Action verb — drives icon + intent in the UI. */
export type ActionVerb =
  "accept" | "reject" | "edit" | "reinspect" | "flag" | "reopen" | "remove-tag" | "review";

export interface SuggestedAction {
  /** PM-facing label for the button. */
  label: string;
  verb: ActionVerb;
  /** Target entity for this specific action. Often (not always) one of the
   *  parent ActionItem's targets. */
  target: ActionTarget;
  /** API endpoint to hit when the action is wired. `null` = action is
   *  documented intent but no endpoint exists yet (Phase 2 work). */
  endpoint: string | null;
  /** Optional confirmation copy for destructive actions (Reject, Remove tag). */
  confirmation?: string;
}

export interface ActionItem {
  /** Stable identity — same item across reads keeps the same id so UI can
   *  preserve scroll position / filter state. */
  id: string;
  kind: ActionItemKind;
  /** One-line title for chip / list row. PM-facing language, not
   *  diagnostic-kind names. */
  title: string;
  /** Optional longer description for the expanded view. */
  description?: string;
  severity: ActionItemSeverity;
  targets: ActionTarget[];
  /** Other action items that must resolve first. UI dims / hides items
   *  with non-empty `blockedBy` until blockers clear. */
  blockedBy: string[];
  /** Buttons the PM can click. First entry is the primary recommendation. */
  suggestedActions: SuggestedAction[];
  /** Underlying diagnostic kinds + targets that synthesized into this
   *  item. For traceability + audit. */
  derivedFrom: Array<{
    diagnosticKind: string;
    target: DiagnosticTarget;
  }>;
}

/**
 * Per-address bundle for surfaces that need both the raw Status<V,K>
 * (for drill-in / audit) and the synthesized ActionItem[] (for PM action).
 */
export interface AddressActionBundle {
  /** Address identifier — same as `addr.property.id`. */
  propertyId: number;
  /** Synthesized action items, in display order (severity-priority then
   *  blocker-first). */
  items: ActionItem[];
}
