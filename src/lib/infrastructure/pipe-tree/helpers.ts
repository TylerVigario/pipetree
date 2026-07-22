/**
 * Shared pipe-tree query helpers: segment-key construction,
 * effective-state computation, continuation pairing edge check, graph
 * reachability (BFS over the inspected network), verdict + diagnostic
 * derivation, per-kind severity / resolver / resolution metadata, and
 * obligation strictness comparators. Touched by every other file in
 * the pipe-tree query layer.
 *
 * Specs:
 *   - docs/pipe-tree/addresses-laterals-branches.md (segment keys, lateralKey, branchKey)
 *   - docs/pipe-tree/pm-review-process.md (effectiveState — qcStatus × resultCode matrix)
 *   - docs/pipe-tree/continuation-pairing.md (providesEdge)
 *   - docs/pipe-tree/addresses-topology-completeness.md (reachesFoundation, reachesAnyTarget, obligation strictness, isWorkComplete)
 *   - docs/pipe-tree/status-diagnostics.md (deriveSegmentVerdict, deriveAddressVerdict, severityFor, resolverFor, resolutionFor)
 */

import {
  AccessPointType,
  BranchTapObligationLevel,
  QcStatus,
  ResultCode,
  TapObligationLevel,
} from "@/lib/enum-metadata";
import type {
  AddressDiagnosticKind,
  AddressStatus,
  AddressVerdict,
  BranchDiagnosticKind,
  BranchVerdict,
  Diagnostic,
  DiagnosticSeverity,
  DiagnosticResolver,
  LateralDiagnosticKind,
  LateralVerdict,
  PairableSegment,
  SegmentDiagnosticKindBase,
  SegmentEntryBase,
  VerdictCore,
} from "./types";

// ============================================================================
// Access-point classification constants
// ============================================================================

export const TERMINAL_TYPES = new Set<AccessPointType>([AccessPointType.F, AccessPointType.CAP]);
export const PL_TERMINAL_TYPES = new Set<AccessPointType>([
  AccessPointType.F,
  AccessPointType.CAP,
  AccessPointType.PL,
]);
export const FOUNDATION_TARGET_TYPES = new Set<AccessPointType>([AccessPointType.F]);

// ============================================================================
// Key derivation
// ============================================================================

export function normalizeSegmentKey(
  fromType: AccessPointType,
  fromId: string,
  toType: AccessPointType,
  toId: string,
): string {
  const a = `${fromType}:${fromId}`;
  const b = `${toType}:${toId}`;
  return a <= b ? `${a}→${b}` : `${b}→${a}`;
}

export function lateralKey(propertyId: number, lateralId: string): string {
  return `${propertyId}|${lateralId}`;
}

export function branchKey(propertyId: number, lateralId: string, branchId: string): string {
  return `${propertyId}|${lateralId}|${branchId}`;
}

// ============================================================================
// Effective state — operator result code + PM override
// ============================================================================

export const ENTRY_ACCEPTED = 1;
export const ENTRY_REJECTED = 2;
export const ENTRY_PENDING = 3;

export type EffectiveState = typeof ENTRY_ACCEPTED | typeof ENTRY_REJECTED | typeof ENTRY_PENDING;

interface EffectiveStateInput {
  resultCode: ResultCode | null;
  qcStatus: QcStatus | null;
}

export function effectiveState(entry: EffectiveStateInput): EffectiveState {
  if (entry.qcStatus === QcStatus.accepted) return ENTRY_ACCEPTED;
  if (entry.qcStatus === QcStatus.rejected) return ENTRY_REJECTED;
  if (entry.resultCode === ResultCode.success) return ENTRY_ACCEPTED;
  if (entry.resultCode === ResultCode.questionable) return ENTRY_PENDING;
  return ENTRY_REJECTED;
}

// ============================================================================
// Continuation pairing — edge inclusion
// ============================================================================

/**
 * Whether a segment-entry provides a graph edge under continuation-pairing.
 * Works for any pipe-type per-entry row (all are `SegmentEntryBase`).
 *
 * `allEntries` should be the set of entries on the same physical segment
 * (same normalized directional key). Partner lookup uses directional key
 * matching (same-direction or reversed).
 */
export function providesEdge(seg: PairableSegment, allEntries: PairableSegment[]): boolean {
  if (!seg.elected) return false;
  if (effectiveState(seg) !== ENTRY_ACCEPTED) return false;
  if (!seg.isContinuation) return true;

  const partner = allEntries.find(
    (s) =>
      s !== seg &&
      s.elected &&
      !s.isContinuation &&
      s.qcStatus !== QcStatus.rejected &&
      ((s.fromType === seg.fromType &&
        s.fromId === seg.fromId &&
        s.toType === seg.toType &&
        s.toId === seg.toId) ||
        (s.fromType === seg.toType &&
          s.fromId === seg.toId &&
          s.toType === seg.fromType &&
          s.toId === seg.fromId)),
  );
  if (!partner) return false;
  return effectiveState(partner) !== ENTRY_ACCEPTED;
}

// ============================================================================
// Graph reachability
// ============================================================================

export function reachesAnyTarget(
  segments: SegmentEntryBase[],
  sourceType: AccessPointType,
  targetTypes: Set<AccessPointType>,
): boolean {
  const adjacency = new Map<string, Set<string>>();
  const nodeKey = (type: AccessPointType, id: string): string => `${type}:${id}`;
  const addEdge = (a: string, b: string): void => {
    if (!adjacency.has(a)) adjacency.set(a, new Set());
    if (!adjacency.has(b)) adjacency.set(b, new Set());
    adjacency.get(a)!.add(b);
    adjacency.get(b)!.add(a);
  };

  for (const seg of segments) {
    if (!providesEdge(seg, segments)) continue;
    addEdge(nodeKey(seg.fromType, seg.fromId), nodeKey(seg.toType, seg.toId));
  }
  if (adjacency.size === 0) return false;

  const sources: string[] = [];
  for (const key of adjacency.keys()) {
    if (parseType(key) === sourceType) sources.push(key);
  }
  if (sources.length === 0) return false;

  const visited = new Set<string>(sources);
  const queue: string[] = [...sources];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const currentType = parseType(current);
    if (currentType && targetTypes.has(currentType)) return true;
    const neighbors = adjacency.get(current);
    if (!neighbors) continue;
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) {
        visited.add(neighbor);
        queue.push(neighbor);
      }
    }
  }
  return false;
}

export function reachesFoundation(
  segments: SegmentEntryBase[],
  sourceType: AccessPointType = AccessPointType.M,
): boolean {
  return reachesAnyTarget(segments, sourceType, FOUNDATION_TARGET_TYPES);
}

function parseType(nodeKey: string): AccessPointType | null {
  const colon = nodeKey.indexOf(":");
  if (colon === -1) return null;
  const code = nodeKey.slice(0, colon);
  // Strict membership — `in` would also match inherited prototype keys
  // like "toString", giving false positives. AccessPointType values are
  // uppercase strings matching the code.
  return (Object.values(AccessPointType) as string[]).includes(code)
    ? (code as AccessPointType)
    : null;
}

// ============================================================================
// Segment verdict derivation — continuation-pairing ladder
// ============================================================================

/**
 * Derive `{ verdict, diagnostic }` for a segment group from its entries.
 * Returns the verdict (VerdictCore) plus an optional diagnostic kind
 * describing the specific failure reason.
 *
 * Mutually-exclusive ladder per continuation-pairing.md:
 * 1. Any accepted original OR accepted original-continuation pair → complete (no diagnostic)
 * 2. Any elected entry is pending, no entry is accepted → pending_review + edge_blocked_by_pending_review
 * 3. Accepted continuation with no original-attempt partner → incomplete + unpaired_continuation
 * 4. Every elected entry is unsuccessful → incomplete + all_attempts_failed
 * 5. No elected entries → not_started + not_inspected
 */
export function deriveSegmentVerdict(entries: SegmentEntryBase[]): {
  verdict: VerdictCore;
  kind: SegmentDiagnosticKindBase | null;
} {
  const elected = entries.filter((e) => e.elected);

  if (elected.length === 0) {
    return { verdict: "not_started", kind: "not_inspected" };
  }

  // Check for edge (accepted original or accepted pair)
  const hasEdge = elected.some((e) => providesEdge(e, entries));
  if (hasEdge) {
    return { verdict: "complete", kind: null };
  }

  const hasAccepted = elected.some((e) => effectiveState(e) === ENTRY_ACCEPTED);
  const hasPending = elected.some((e) => effectiveState(e) === ENTRY_PENDING);

  // Pending entries + no accepted entry → blocked on PM review
  if (!hasAccepted && hasPending) {
    return { verdict: "pending_review", kind: "edge_blocked_by_pending_review" };
  }

  // Accepted continuation without a partner → unpaired
  const hasUnpairedContinuation = elected.some(
    (e) => e.isContinuation && effectiveState(e) === ENTRY_ACCEPTED && !providesEdge(e, entries),
  );
  if (hasUnpairedContinuation) {
    return { verdict: "incomplete", kind: "unpaired_continuation" };
  }

  // Every elected is unsuccessful (rejected)
  return { verdict: "incomplete", kind: "all_attempts_failed" };
}

/**
 * Human description for a segment verdict + optional diagnostic kind.
 * Used to populate `statusDescription` on segment status objects.
 */
export function describeSegmentVerdict(
  verdict: VerdictCore,
  kind: SegmentDiagnosticKindBase | null,
): string {
  switch (verdict) {
    case "complete":
      return "Complete — edge contributed";
    case "pending_review":
      return "Pending PM review";
    case "incomplete":
      if (kind === "unpaired_continuation") return "Unpaired continuation";
      if (kind === "all_attempts_failed") return "All attempts failed";
      return "Incomplete";
    case "not_started":
      return "Not inspected";
  }
}

// ============================================================================
// Diagnostic construction
// ============================================================================

/**
 * Severity lookup for every diagnostic kind. Mirrors the Severity column
 * in docs/pipe-tree/pm-review-process.md "Resolving completeness error states."
 */
export function severityFor(kind: AddressDiagnosticKind): DiagnosticSeverity {
  // Only the two chain_signature_changed / review_pending manhole-warning
  // kinds would be "warning"; mainline-side isn't in AddressDiagnosticKind
  // so every value here is "error."
  switch (kind) {
    default:
      return "error";
  }
}

/**
 * Resolver lookup for every diagnostic kind. Mirrors the Resolver column
 * in docs/pipe-tree/pm-review-process.md.
 */
export function resolverFor(kind: AddressDiagnosticKind): DiagnosticResolver {
  // PM-owned kinds: entry pending, all unlinked/conflicting, segment edge-blocked
  if (kind === "entry_pending_review") return "pm";
  if (kind.endsWith("_conflicting_declarations")) return "pm";
  if (/_unlinked(_|$)/.test(kind)) return "pm";
  if (kind.endsWith("_edge_blocked_by_pending_review")) return "pm";
  // Operator-owned: everything else (not_inspected, endpoint_not_reached,
  // foundation_not_reached, unpaired_continuation, all_attempts_failed)
  return "operator";
}

/**
 * Resolution hint lookup for every diagnostic kind. Procedural text
 * matching the Resolution column in pm-review-process.md.
 */
export function resolutionFor(kind: AddressDiagnosticKind): string {
  if (kind === "entry_pending_review") {
    return "PM reviews the entry — Accept (trust), Reject (re-inspect), or Flag (defer).";
  }
  if (kind === "lateral_not_inspected") return "Operator inspects the lateral.";
  if (kind === "lateral_endpoint_not_reached") {
    return "Re-inspect the lateral to reach a terminal, or PM accepts the endpoint if valid.";
  }
  if (kind === "lateral_unlinked") {
    return "Retroactive tap on the mainline entry, mainline redo, or PM override.";
  }
  if (kind === "lateral_conflicting_declarations") {
    return "PM rejects the incorrect mainline tap(s). Winning tap stays; others fall out.";
  }
  if (kind === "branch_not_inspected") return "Operator inspects the branch.";
  if (kind === "branch_endpoint_not_reached") {
    return "Re-inspect the branch, or PM accepts the endpoint if valid.";
  }
  if (kind === "branch_unlinked_direct") {
    return "Edit a parent inspection to add the declaring tap, Accept the orphan if valid, or request parent re-inspection.";
  }
  if (kind === "branch_unlinked_transitive") {
    return "Resolve the parent's unlinkage — this branch's status re-derives automatically.";
  }
  if (kind === "branch_unlinked_rootless_chain") {
    return "Edit the chain's topmost node to add a mainline-tap declaration, re-inspect the root, or PM override.";
  }
  if (kind === "branch_conflicting_declarations") {
    return "PM rejects the incorrect tap(s). Winning tap's inspection stays; rejected tap's becomes unlinked.";
  }
  if (kind === "building_foundation_not_reached") {
    return "Edit the lateral/branch to remove the over-tagged building if invalid; otherwise operator re-inspects to reach F.";
  }
  if (kind.endsWith("_segment_not_inspected")) return "Operator inspects the segment.";
  if (kind.endsWith("_segment_unpaired_continuation")) {
    return "Reject the standalone continuation if the claim is wrong; otherwise crew adds an original-attempt entry.";
  }
  if (kind.endsWith("_segment_all_attempts_failed")) {
    return "Accept an unsuccessful entry if ground truth; otherwise crew re-inspects.";
  }
  if (kind.endsWith("_segment_edge_blocked_by_pending_review")) {
    return "PM Accepts or Rejects the pending entry — review unblocks the edge or reveals the true state.";
  }
  return "";
}

/**
 * Construct a Diagnostic for a lateral-scope kind.
 */
export function lateralDiagnostic(
  kind: LateralDiagnosticKind,
  lateralKeyValue: string,
): Diagnostic<LateralDiagnosticKind> {
  const flatKind = `lateral_${kind}` as AddressDiagnosticKind;
  return {
    kind,
    severity: "error",
    resolver: resolverFor(flatKind),
    resolution: resolutionFor(flatKind),
    target: { scope: "lateral", lateralKey: lateralKeyValue },
  };
}

/**
 * Construct a Diagnostic for a branch-scope kind.
 */
export function branchDiagnostic(
  kind: BranchDiagnosticKind,
  branchKeyValue: string,
): Diagnostic<BranchDiagnosticKind> {
  const flatKind = `branch_${kind}` as AddressDiagnosticKind;
  return {
    kind,
    severity: "error",
    resolver: resolverFor(flatKind),
    resolution: resolutionFor(flatKind),
    target: { scope: "branch", branchKey: branchKeyValue },
  };
}

/**
 * Construct a Diagnostic for a segment-scope kind on a lateral segment.
 */
export function lateralSegmentDiagnostic(
  kind: SegmentDiagnosticKindBase,
  segmentKeyValue: string,
  lateralKeyValue: string,
): Diagnostic<SegmentDiagnosticKindBase> {
  const flatKind = `lateral_segment_${kind}` as AddressDiagnosticKind;
  return {
    kind,
    severity: "error",
    resolver: resolverFor(flatKind),
    resolution: resolutionFor(flatKind),
    target: { scope: "lateral-segment", segmentKey: segmentKeyValue, lateralKey: lateralKeyValue },
  };
}

/**
 * Construct a Diagnostic for a segment-scope kind on a branch segment.
 */
export function branchSegmentDiagnostic(
  kind: SegmentDiagnosticKindBase,
  segmentKeyValue: string,
  branchKeyValue: string,
): Diagnostic<SegmentDiagnosticKindBase> {
  const flatKind = `branch_segment_${kind}` as AddressDiagnosticKind;
  return {
    kind,
    severity: "error",
    resolver: resolverFor(flatKind),
    resolution: resolutionFor(flatKind),
    target: { scope: "branch-segment", segmentKey: segmentKeyValue, branchKey: branchKeyValue },
  };
}

/**
 * Construct a Diagnostic for a segment-scope kind on a mainline segment.
 */
export function mainlineSegmentDiagnostic(
  kind: SegmentDiagnosticKindBase,
  segmentKeyValue: string,
): Diagnostic<SegmentDiagnosticKindBase> {
  return {
    kind,
    severity: "error",
    resolver: kind === "edge_blocked_by_pending_review" ? "pm" : "operator",
    resolution: resolutionFor(`mainline_segment_${kind}` as unknown as AddressDiagnosticKind),
    target: { scope: "mainline-segment", segmentKey: segmentKeyValue },
  };
}

// ============================================================================
// Lateral/Branch verdict derivation — blockers set
// ============================================================================

/**
 * Blockers-based verdict derivation for lateral/branch.
 * A "blocker" is either:
 *   - a self-error diagnostic (severity=error), OR
 *   - a diagnostic on a non-complete segment (bubbled).
 *
 * First matching row wins:
 *   1. Any blocker kind ends in `_conflicting_declarations` → conflicted
 *   2. Any blocker kind matches `_unlinked` or `_unlinked_*` → unlinked
 *   3. No blockers AND segments exist → complete
 *   4. No blockers AND no segments → not_started
 *   5. Every blocker has resolver=pm → pending_review
 *   6. Otherwise → incomplete
 */
export function deriveVerdictFromBlockers<V extends LateralVerdict | BranchVerdict>(
  selfDiagnostics: Diagnostic<string>[],
  segments: Array<{ status: VerdictCore; diagnostics: Diagnostic<string>[] }>,
): V {
  const blockers: Diagnostic<string>[] = [
    ...selfDiagnostics.filter((d) => d.severity === "error"),
    ...segments.filter((s) => s.status !== "complete").flatMap((s) => s.diagnostics),
  ];

  if (blockers.some((b) => b.kind.endsWith("_conflicting_declarations"))) {
    return "conflicted" as V;
  }
  if (blockers.some((b) => /_unlinked(_|$)/.test(b.kind) || b.kind === "unlinked")) {
    return "unlinked" as V;
  }
  if (blockers.length === 0) {
    return (segments.length === 0 ? "not_started" : "complete") as V;
  }
  if (blockers.every((b) => b.resolver === "pm")) {
    return "pending_review" as V;
  }
  return "incomplete" as V;
}

// ============================================================================
// Address verdict derivation — flat-view ladder
// ============================================================================

/**
 * Derive AddressStatus verdict from the flat diagnostics list.
 * NR is NOT a verdict — scope is on `obligationLevel`. Consumers
 * filter separately.
 *
 * First matching row wins:
 *   1. No error-severity diagnostics → complete
 *   2. Any diagnostic kind ends in `_conflicting_declarations` → conflicted
 *   3. Any diagnostic kind matches `_unlinked` or `_unlinked_*` → unlinked
 *   4. Every error has resolver=pm → pending_review
 *   5. Otherwise → incomplete
 */
export function deriveAddressVerdict(diagnostics: Diagnostic<string>[]): AddressVerdict {
  const errors = diagnostics.filter((d) => d.severity === "error");
  if (errors.length === 0) return "complete";
  if (errors.some((d) => d.kind.endsWith("_conflicting_declarations"))) return "conflicted";
  if (errors.some((d) => /_unlinked(_|$)/.test(d.kind) || d.kind === "unlinked")) return "unlinked";
  if (errors.every((d) => d.resolver === "pm")) return "pending_review";
  return "incomplete";
}

// ============================================================================
// Work-completion predicate
// ============================================================================

/**
 * Is this address part of complete work? Combines scope with verdict:
 * NR addresses are never work-complete; in-scope addresses need
 * verdict === "complete". See docs/pipe-tree/project-completion.md.
 */
export function isWorkComplete(addr: AddressStatus): boolean {
  return addr.obligationLevel !== TapObligationLevel.nr && addr.status === "complete";
}

// ============================================================================
// Obligation strictest-wins
// ============================================================================

/** Order of strictness for mainline-tap obligations (lower index = stricter). */
const MAINLINE_OBLIGATION_RANK: Record<TapObligationLevel, number> = {
  [TapObligationLevel.full]: 0,
  [TapObligationLevel.pl]: 1,
  [TapObligationLevel.nr]: 2,
};

/** Strictest-wins for mainline-tap obligations: Full < PL < NR. */
export function strictestMainlineObligation(levels: TapObligationLevel[]): TapObligationLevel {
  if (levels.length === 0) return TapObligationLevel.nr;
  return levels.reduce((acc, cur) =>
    MAINLINE_OBLIGATION_RANK[cur] < MAINLINE_OBLIGATION_RANK[acc] ? cur : acc,
  );
}

/** Order of strictness for branch-tap obligations (Requested < NotRequested). */
const BRANCH_OBLIGATION_RANK: Record<BranchTapObligationLevel, number> = {
  [BranchTapObligationLevel.requested]: 0,
  [BranchTapObligationLevel.not_requested]: 1,
};

/** Strictest-wins for branch-tap obligations: Requested < NotRequested. */
export function strictestBranchObligation(
  levels: BranchTapObligationLevel[],
): BranchTapObligationLevel {
  if (levels.length === 0) return BranchTapObligationLevel.not_requested;
  return levels.reduce((acc, cur) =>
    BRANCH_OBLIGATION_RANK[cur] < BRANCH_OBLIGATION_RANK[acc] ? cur : acc,
  );
}

// ============================================================================
// Verdict description helpers
// ============================================================================

export function describeStatus(
  verdict: string,
  diagnosticCounts: Partial<Record<string, number>>,
): string {
  const total = Object.values(diagnosticCounts).reduce<number>(
    (sum, n) => sum + (typeof n === "number" ? n : 0),
    0,
  );
  switch (verdict) {
    case "complete":
      return "Complete";
    case "not_started":
      return "Not started";
    case "pending_review":
      return `Pending review${total > 0 ? ` (${total} ${total === 1 ? "item" : "items"})` : ""}`;
    case "conflicted":
      return `Conflicting declarations${total > 1 ? ` — ${total} issues` : ""}`;
    case "unlinked":
      return `Unlinked${total > 1 ? ` — ${total} issues` : ""}`;
    case "incomplete":
      return `Incomplete${total > 0 ? ` — ${total} ${total === 1 ? "issue" : "issues"}` : ""}`;
    default:
      return verdict;
  }
}
