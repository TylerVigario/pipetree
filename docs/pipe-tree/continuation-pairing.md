---
implementedBy:
  - src/lib/infrastructure/pipe-tree/helpers.ts
  - src/lib/infrastructure/pipe-tree/mainline.ts
stability: current
---

# Continuation Pairing

Segment-level primitive: when does a pipe segment provide an edge in the reachability graph? Used by both address completeness ([`addresses-topology-completeness.md`](addresses-topology-completeness.md)) and mainline completeness ([`mainline-completeness.md`](mainline-completeness.md)).

Worked examples (case-by-case input/output walkthroughs that read as test oracles) live in [`continuation-pairing-examples.md`](continuation-pairing-examples.md).

## The flag

`isContinuation` is an operator claim on a single entry: _"my run completes another run's unfinished work."_ Continuations exist because some segments can't be inspected end-to-end in one pass — collapses, obstructions, or pipe length make it impossible. A first attempt fails partway; a second attempt picks up from the stoppage point. Together they equal a single complete inspection.

### Direction is independent

The flag is orthogonal to direction. Two pickup patterns qualify:

- **Opposite-end pickup** (traditional reversal). Operator inspects from the opposite access point and pushes back toward the original entry. `from`/`to` of the continuation is the reverse of the original attempt's `from`/`to`.
- **Same-end pickup**. Operator drives the crawler to where the previous attempt stopped (skipping recording on the already-covered portion), zeros the footage at that point, and starts a fresh recording from there. `from`/`to` of the continuation is the same as the original attempt's. Less common; generally discouraged (re-running the whole segment from scratch avoids video-stitching complexity), but a real operational pattern.

The earlier name `isReversal` misrepresented the semantic — pickup is what matters, direction is incidental.

## The rule

**A continuation never contributes an edge on its own.** It must pair with an original-attempt partner (`isContinuation = false`) on the same physical segment.

Given a segment with election resolved (see [`election.md`](election.md)) and topology filter applied (QC-rejected entries already excluded, see [`pm-review-process.md`](pm-review-process.md)), edge inclusion is:

| Original-attempt elected state | Continuation elected state | Edge exists?               |
| ------------------------------ | -------------------------- | -------------------------- |
| accepted                       | (any or none)              | Yes — via original         |
| unsuccessful or pending        | accepted                   | Yes — via pair             |
| unsuccessful or pending        | unsuccessful or pending    | No                         |
| none                           | accepted                   | No — unpaired continuation |
| none                           | anything else              | No                         |

Effective states referenced above are the operator-level result codes (`success`, `questionable`, `unsuccessful`) without PM override — QC-rejected is already filtered before this rule runs, and QC-accepted already maps to `accepted`.

"Same physical segment" for partner lookup means **same directional key OR reversed directional key**. Both directions count because both pickup patterns are valid.

## Why a lone continuation success doesn't suffice

A standalone continuation success claims the operator completed a segment another attempt started, but there's no record of the starting attempt. That either means:

- The original attempt never happened (the entry was misclassified as a continuation).
- The original happened but was never recorded (data loss).
- The continuation stands alone as a full inspection (in which case it shouldn't be tagged `isContinuation`).

All three are operator-correctable at entry time. A PM-validated "continuation standalone" workflow could resolve the edge cases but isn't built; today an unpaired continuation renders as an error.

## Original and continuation both elect

Under [`election.md`](election.md), scope includes `isContinuation`. Original attempts and continuations on the same physical segment live in different buckets — they don't compete. A single physical segment can have multiple elected entries simultaneously: up to one original-attempt per directional bucket, up to one continuation per directional bucket.

The pairing rule above checks the elected entries across the relevant buckets. QC-rejected entries never reach this rule.

## Per-pipe-type nuances

The rule is uniform, but the physical segments it applies to differ:

- **Mainline** — segment is `MH X → MH Y` (or `MH ↔ CB` on storm). Originals and continuations both pair within the same physical segment regardless of which MH the operator entered from.
- **Lateral** — segment is typically `M → F`, `M → PL`, or a composite leg like `M → CO 1` or `CO 1 → F`.
- **Branch** — segment is along the branch chain on a lateral, e.g. `B → F` or `B → CAP`. Same pairing semantics.

## Segment statuses — the entities the rule produces

A segment is a first-class pipe-tree entity. Each pipe-type has its own segment status implementing the `Status<V, K>` primitive from [`status-diagnostics.md`](status-diagnostics.md):

- `LateralSegmentStatus` — a segment on a lateral run. Member of `LateralStatus.segments[]`.
- `BranchSegmentStatus` — a segment on a branch run. Member of `BranchStatus.segments[]`.
- `MainlineSegmentStatus` — a segment between two manholes (`MH X → MH Y`). Member of `MainlineStatus.segments[]`.

Continuation pairing IS the derivation engine for all three. The verdict and kind enums are shared across pipe types today (with per-pipe-type aliases kept distinct for future divergence).

### Verdict enum + diagnostic kinds

Segment statuses use `VerdictCore` unmodified — the same four verdicts (`complete` / `incomplete` / `not_started` / `pending_review`) used at every other scope. `LateralSegmentVerdict` / `BranchSegmentVerdict` / `MainlineSegmentVerdict` are type aliases of `VerdictCore` (see [`status-diagnostics.md`](status-diagnostics.md)).

The specific "why" for each non-`complete` verdict lives in the diagnostic kind. `SegmentDiagnosticKindBase` and its three per-pipe-type aliases are defined in [`status-diagnostics.md`](status-diagnostics.md). Values:

- `not_inspected` — verdict `not_started`; parent declared but no elected entries
- `unpaired_continuation` — verdict `incomplete`; accepted continuation with no partner
- `all_attempts_failed` — verdict `incomplete`; every elected entry unsuccessful
- `edge_blocked_by_pending_review` — verdict `pending_review`; pending entries may unblock

One kind per non-`complete` segment because the derivation is a mutually-exclusive ladder (below). A `complete` segment emits no diagnostic.

### Verdict derivation — mutually exclusive ladder

The five conditions are mutually exclusive — only one applies to any given segment. The priority numbering here is for readability, not evaluation order; `deriveSegmentVerdict` in `helpers.ts` checks them in a different order (cheapest checks first) but produces identical outcomes because the conditions can't overlap.

| Priority | Condition                                                                               | Verdict          | Diagnostic kind emitted          |
| -------- | --------------------------------------------------------------------------------------- | ---------------- | -------------------------------- |
| 1        | Elected accepted original OR accepted original-continuation pair                        | `complete`       | _(none)_                         |
| 2        | ≥1 elected entry has effective state `pending`, no entry is already `accepted`          | `pending_review` | `edge_blocked_by_pending_review` |
| 3        | Accepted continuation with no elected original-attempt partner (same-direction or reversed) | `incomplete` | `unpaired_continuation`          |
| 4        | Every elected entry is `unsuccessful`                                                   | `incomplete`     | `all_attempts_failed`            |
| 5        | No elected entries at all                                                               | `not_started`    | `not_inspected`                  |

### Resolution + resolver per kind

| Kind                               | Resolution                                                                      | Resolver   | Severity |
| ---------------------------------- | ------------------------------------------------------------------------------- | ---------- | -------- |
| `not_inspected`                    | Operator inspects the segment                                                   | `operator` | `error`  |
| `unpaired_continuation`            | Add an original-attempt entry (fail closes the pair; success covers standalone) | `operator` | `error`  |
| `all_attempts_failed`              | Re-inspect the segment                                                          | `operator` | `error`  |
| `edge_blocked_by_pending_review`   | PM reviews the pending entry — Accept unblocks; Reject reveals the true state   | `pm`       | `error`  |

These fields populate `Diagnostic.resolution`, `Diagnostic.resolver`, and `Diagnostic.severity` on every segment-status `diagnostics[]` entry. Uniform across all three pipe types.

### Segment parents — three scopes, one rule

The pairing derivation is identical regardless of which pipe-type segment is being evaluated. The parent context only determines where the resulting status lives and how its diagnostics surface:

- `LateralSegmentStatus` members of `LateralStatus.segments[]` roll up to `AddressStatus.diagnostics` as `lateral_segment_<kind>` with target `{ scope: "lateral-segment", segmentKey, lateralKey }`.
- `BranchSegmentStatus` members of `BranchStatus.segments[]` roll up to `AddressStatus.diagnostics` as `branch_segment_<kind>` with target `{ scope: "branch-segment", segmentKey, branchKey }`.
- `MainlineSegmentStatus` members of the project's mainline-segment array surface via the synthesis layer's `deriveMainlineSegmentActionItems` (see [`action-items.md`](action-items.md)) as `mainline_segment_needs_attention` items on the mainline tab. There is no `MainlineStatus` aggregate — the mainline-side aggregate scope is deferred until the manhole-review workflow is built (see [`mainline-completeness.md`](mainline-completeness.md)). Mainline-segment diagnostics do not roll up to address-flat view because mainline segments aren't address-scoped; they're segment-scoped and consumed at their own surface.

The primitive `providesEdge` runs unchanged; the only per-pipe-type variation is the parent surface that consumes the rollup.

## Where this rule is implemented

- `providesEdge` in [`helpers.ts`](../../src/lib/infrastructure/pipe-tree/helpers.ts) — the actual pairing check per segment-entry. Returns `true` when the entry contributes the edge, considering its elected status, effective state, `isContinuation` flag, and (for continuations) whether a same- or reverse-direction original-attempt partner exists with a state that requires the continuation to vote. Multiple entries on the same physical segment can each return `true`; the BFS only needs one.
- `deriveSegmentVerdict` in [`helpers.ts`](../../src/lib/infrastructure/pipe-tree/helpers.ts) — wraps `providesEdge` plus the priority ladder below to produce `{ verdict, kind }` per segment-group.
- Invoked from segment grouping inline in `groupSegmentsForLateral` / `groupSegmentsForBranch` in [`laterals.ts`](../../src/lib/infrastructure/pipe-tree/laterals.ts) and from per-segment loops in [`mainline.ts`](../../src/lib/infrastructure/pipe-tree/mainline.ts).
- The reachability BFS in `reachesAnyTarget` / `reachesFoundation` (helpers.ts) calls `providesEdge` per candidate edge during graph traversal.

Pure derivation — no DB writes, no write-time maintenance. Pairing is recomputed on every read.
