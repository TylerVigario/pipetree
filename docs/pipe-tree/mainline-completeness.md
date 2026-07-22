---
implementedBy: []
stability: target
---

# Mainline Completeness Model — Emergent Chains and Manhole Review

Target-state spec for how the system reasons about the public
mainline network from emergent inspection data. The mainline side
is **human-work-heavy by design**: the system surfaces facts, PMs
provide judgment. Operators are ground truth — pre-drawn maps,
GIS layers, and pipe plans all lie.

> **Design debt — operator-first boundary input.** The PM manhole
> review workflow described below is a workaround for missing
> operator input. The honest design is: the operator standing next
> to the MH at inspection time should record the boundary
> resolution (`dead_end` / `out_of_scope` / `top_of_line`) as part
> of the mainline entry, not leave it to a PM to reverse-engineer
> weeks later from graph termini. Likely shape: a
> `MainlineTermination` field (or sibling record) on the mainline
> inspection entry carrying the resolution enum, captured at
> finalize time. PM review would then only surface the cases where
> the operator was uncertain or contradicted the emergent chain
> graph. This spec does not commit to that redesign yet — kept
> here as a known design debt to revisit before Step 3 (schema).

## Primitives this spec builds on

Three segment-level primitives feed the rules below. Each has its own spec; this doc references them rather than redefining them.

- **Election** — which entry is the canonical run for a `MH X → MH Y` segment. See [`election.md`](election.md). Newest `createdAt` in scope wins; original attempts and continuations elect independently.
- **Effective state** — operator result code + PM QC override collapsed to `accepted` / `rejected` / `pending`. See [`pm-review-process.md`](pm-review-process.md). QC-rejected entries are filtered out at the query level.
- **Continuation pairing** — when a segment provides an edge. See [`continuation-pairing.md`](continuation-pairing.md). Applies uniformly to mainline segments — a continuation (same-end or opposite-end pickup) pairs with its original attempt to close the segment.

## Rules

1. **Chain graph is emergent.** Build it from segments that provide an edge per the primitives above. See the topology axis in [`result-code-semantics.md`](result-code-semantics.md).
2. **Chains = connected components** of the chain graph. Nodes are
   `(MH type id, MH id)` tuples; edges are qualifying segments.
3. **Chain termini** (degree-1 MHs) are automatic review candidates.
4. **Internal junctions** (degree ≥ 2) are neither candidates nor
   cleared by default — they exist in a neutral "pass-through"
   state and can be promoted to candidates via operator annotation
   or manual PM selection.
5. **Every review candidate needs an explicit PM resolution.** No
   auto-clearing.
6. **Mainline fully resolved** when every candidate has a closed
   resolution AND every chain-participating entry is success-state
   (via Accept or direct success) AND every unsuccessful entry has
   been re-inspected, re-elected, or rejected.
7. **The system never claims the mainline network is complete.** It
   only reports what the PM has signed off on. Unknown sidelines
   the operator never saw will slip through any "fully resolved"
   project. That's the honest limit.

## What the model can and cannot infer

**Can:**

- Which segments the operator has proven exist (success + questionable,
  not rejected)
- How those segments chain together
- Which MHs are chain termini
- Which candidates have been human-reviewed

**Cannot:**

- **Missing segments between chains.** If `MH 1 → MH 2` and
  `MH 3 → MH 4` both exist but `MH 2 → MH 3` doesn't, the system
  has no way to know whether the gap is real or an un-inspected
  segment waiting to be run. PMs resolve via follow-up with the
  operator or scheduling investigation.
- **Sidelines at an internal junction.** If `MH 2` has graph degree
  2 in the chain, there may still be an uninspected sideline from
  `MH 2` to a phantom `MH 2a` that the operator never ran through.
  The chain graph treats `MH 2` as a pass-through and the phantom
  `MH 2a` doesn't exist at all. **This is why every MH is a
  candidate for review, not just degree-1 ones.** Operator
  annotation (future) and manual PM promotion are the escape
  valves.
- **Whether a chain terminus is a real dead-end.** Degree 1 in the
  chain graph means the chain ends there in our data. It does not
  mean the pipe ends there — could continue into another project,
  into a cap past the MH, into a section the operator couldn't
  reach. PM reviews determine the meaning.
- **Missing taps on an inspected mainline.** Operator missed a
  sixth lateral tap and only logged five. Caught eventually by the
  downstream orphaned-lateral signal, not by mainline-side
  inference.

## Vocabulary

| Term                  | What it is                                                                                                                                                      |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **MainlineSegmentStatus** | A `MH X → MH Y` pipe run modeled as a `Status<MainlineSegmentVerdict, MainlineSegmentDiagnosticKind>`. Contains `MainlineSegment[]` (per-entry rows). Produced by [`continuation-pairing.md`](continuation-pairing.md).           |
| **MainlineSegment**   | Individual inspection-entry row inside a MainlineSegmentStatus.                                                                                                     |
| **Inspected segment** | MainlineSegmentStatus whose verdict is `complete` — the segment contributes an edge to the chain graph.                                                             |
| **MainlineStatus**   | Connected-component aggregate — modeled as a `Status<MainlineVerdict, MainlineDiagnosticKind>`. Parallels `AddressStatus` on the mainline side. Flat view rolls up descendant diagnostics (MainlineSegmentStatus + ManholeStatus). |
| **ManholeStatus**     | Per-MH review candidate — `Status<ManholeVerdict, ManholeDiagnosticKind>`. Surfaced automatically for chain termini, optionally promoted for junctions.          |
| **Chain terminus**    | MH with exactly 1 segment attached inside a chain. Automatic review candidate — emits a ManholeStatus.                                                          |
| **Internal junction** | MH with 2+ segments attached. Neutral state — no ManholeStatus produced (absence is the state). Can be promoted via operator annotation or PM manual selection to become a candidate with its own ManholeStatus.    |
| **Manhole review**    | DB row (`MainlineManholeReview`) carrying the PM's resolution. Drives the ManholeStatus verdict; reversible when field conditions change.                        |

## Manhole review resolutions

| Resolution              | Closed?      | Meaning                                                                                     |
| ----------------------- | ------------ | ------------------------------------------------------------------------------------------- |
| `dead_end`              | Yes          | Pipe physically terminates at or just past this MH.                                         |
| `out_of_scope`          | Yes          | Pipe continues past this MH into another project or jurisdiction.                           |
| `top_of_line`           | Yes          | Topmost upstream MH — nothing flows in from above. Operational distinction from `dead_end`. |
| `junction_confirmed`    | Yes          | PM verified no uninspected sidelines at a promoted internal junction.                       |
| `follow_up_operator`    | No (pending) | PM has questions, opened a conversation with the field operator.                            |
| `investigate_scheduled` | No (pending) | PM dispatched a follow-up inspection via the hit-list feature.                              |

Resolutions are a closed dev-controlled set — a Postgres enum like every
other closed set. Adding a new value is a schema edit plus a
migration. Reviews are reversible — if an operator pushes past a
`dead_end` MH and finds more pipe, the review auto-unlocks.

## Status types

All three mainline entity types implement the `Status<V, K>` primitive defined in [`status-diagnostics.md`](status-diagnostics.md). Same contract as address-side entities — `status` + `statusDescription` + `diagnostics` + `diagnosticCounts` fields on every one.

### MainlineSegmentStatus

Per-`MH X → MH Y` segment group. Produced by [`continuation-pairing.md`](continuation-pairing.md); uses `VerdictCore` unmodified (`complete` when the segment contributes an edge; `pending_review` / `incomplete` / `not_started` otherwise, with the specific reason in the diagnostic kind — `edge_blocked_by_pending_review` / `unpaired_continuation` / `all_attempts_failed` / `not_inspected`).

```ts
interface MainlineSegmentStatus extends Status<MainlineSegmentVerdict, MainlineSegmentDiagnosticKind> {
  key: string;                   // normalized: "MH A ↔ MH B"
  fromType: AccessPointType; fromId: string;
  toType: AccessPointType;   toId: string;
  pipeSystem: PipeSystem | null;
  distance: number;
  entries: MainlineSegment[];
  taps: MainlineTapRef[];        // taps discovered on entries in this segment — each declares a lateral at the tap's destination
  // Inherited: status, statusDescription, diagnostics, diagnosticCounts
}

interface MainlineSegment {
  // per-entry row (was SegmentEntry in old types.ts)
  id: number; submissionId: number;
  elected: boolean; createdAt: Date;
  isContinuation: boolean;
  direction: Direction | null;
  resultCode: ResultCode | null; qcStatus: QcStatus | null;
  distance: number | null;
  // ...operator/date/notes/files
}
```

### ManholeStatus

Per-MH review state. One `ManholeStatus` per candidate MH in a chain — a chain terminus gets one automatically, an internal junction gets one only when promoted.

```ts
type ManholeVerdict =
  | "unreviewed_candidate"         // candidate, no review row yet
  | "review_pending"               // review exists, resolution is follow_up_operator or investigate_scheduled
  | "review_closed";               // review exists, closed resolution (dead_end, out_of_scope, top_of_line, junction_confirmed)
// Internal junctions that aren't promoted candidates don't produce a
// ManholeStatus at all — the absence IS the state. "pass_through" was
// never a real verdict value; removed here so the enum matches reality.

interface ManholeStatus extends Status<ManholeVerdict, ManholeDiagnosticKind> {
  mhTypeId: number;
  mhId: string;                    // the "X" in "MH X"
  degreeInChain: number;           // number of chain-participating segments attached
  promotionSource: "chain_terminus" | "operator_annotation" | "pm_manual";
  review: MainlineManholeReviewRow | null;  // null = unreviewed_candidate
  chainSignatureCurrent: string;   // sorted segment keys; compare to review.chainSignature for "changed" detection
  // Inherited: status, statusDescription, diagnostics, diagnosticCounts
}
```

Only promoted or terminus MHs produce a ManholeStatus. Internal junctions without promotion don't carry one — the absence IS the state.

### MainlineStatus

Top-level mainline aggregate. Analogous to `AddressStatus`: one per connected component of the chain graph, flat view rolls up every descendant's diagnostics.

```ts
type MainlineVerdict = VerdictCore | "fully_resolved";
// Expanded values:
//   "fully_resolved"  — every candidate closed, every segment contributes an edge (mainline-specific replacement for core `complete`)
//   "complete"        — not used at chain scope today (fully_resolved is the chain's "done" state)
//   "incomplete"      — segment-side issues or operator-owned failures
//   "not_started"     — chain exists in the graph but no data yet (rare)
//   "pending_review"  — all error diagnostics are PM-resolvable (manhole pending, segment pending, or entry pending)
//
// Per-kind counts live in diagnosticCounts — consumers distinguishing
// "manhole-unreviewed vs manhole-pending vs segment-pending" read:
//   `mainline.diagnosticCounts["manhole_unreviewed_candidate"]`
//   `mainline.diagnosticCounts["manhole_review_pending"]`
//   `mainline.diagnosticCounts["mainline_segment_edge_blocked_by_pending_review"]`

interface MainlineStatus extends Status<MainlineVerdict, MainlineDiagnosticKind> {
  id: string;                      // chain signature / key — sorted member segment keys
  nodes: { mhTypeId: number; mhId: string }[];
  segments: MainlineSegmentStatus[];
  manholes: ManholeStatus[];       // ONLY review candidates (termini + promoted junctions)
  // Inherited: status, statusDescription, diagnostics, diagnosticCounts
  //   diagnostics is the FLAT view — every descendant's diagnostics with
  //   target markers. Identical pattern to AddressStatus.
}
```

### Status derivation

**MainlineSegmentStatus** — see [`continuation-pairing.md`](continuation-pairing.md).

**ManholeStatus**:

| Priority | Condition                                                                        | Status            | Diagnostic emitted          |
| -------- | -------------------------------------------------------------------------------- | ----------------- | --------------------------- |
| 1        | No review row                                                                    | `unreviewed_candidate` | `unreviewed_candidate` |
| 2        | `review.resolution` is a closed resolution AND chainSignature matches current    | `review_closed`   | _(none — not an error state)_ |
| 3        | `review.resolution` is a closed resolution AND chainSignature has changed        | `review_pending`  | `chain_signature_changed`   |
| 4        | Review row exists with a non-closed (pending) resolution                         | `review_pending`  | `review_pending`            |

Priority 3's verdict is `review_pending` (not `unreviewed_candidate`) because a review DID happen — it's just potentially stale. Distinguishing via the `chain_signature_changed` diagnostic tells PM "re-check this closed review" rather than "review this for the first time."

**MainlineStatus** — first matching row wins:

| Priority | Condition                                                                             | Status           |
| -------- | ------------------------------------------------------------------------------------- | ---------------- |
| 1        | No `severity: "error"` diagnostics AND every ManholeStatus is `review_closed`         | `fully_resolved` |
| 2        | Every `error` diagnostic has `resolver: "pm"` (manhole, segment, or entry pending)    | `pending_review` |
| 3        | Otherwise (operator-owned segment issues, data integrity, etc.)                       | `incomplete`     |

`fully_resolved` is the mainline analog to `address.status === "complete"`. `pending_review` covers every chain where the only remaining work is PM review — whether the pending item is a manhole (unreviewed_candidate or review_pending), a segment (edge_blocked_by_pending_review), or an entry (pending_review). Consumers needing the specific kind of pending review read `diagnosticCounts`, not the verdict.

## Completion math

`ProjectCompletion.mainline` remains a numeric rollup for the dashboard (how many chains / segments are fully resolved). Every count is derivable from the MainlineStatus set without re-walking segments:

```ts
// Derivable from the MainlineStatus[] array — no re-derivation needed.
mainline.chainsCount             = chains.length
mainline.chainsFullyResolved     = chains.filter(c => c.status === "fully_resolved").length
mainline.candidates              = chains.reduce((n, c) => n + c.manholes.length, 0)
mainline.candidatesResolved      = chains.reduce((n, c) => n + c.manholes.filter(m => m.status === "review_closed").length, 0)
mainline.candidatesPending       = chains.reduce((n, c) => n + c.manholes.filter(m => m.status === "review_pending").length, 0)
mainline.candidatesUnreviewed    = chains.reduce((n, c) => n + c.manholes.filter(m => m.status === "unreviewed_candidate").length, 0)
mainline.segmentsInChain         = chains.reduce((n, c) => n + c.segments.filter(s => s.status === "complete").length, 0)
// Per-segment quality axis derived from segments[].entries[] in the usual way.
```

## Schema sketch

None of this exists today:

```text
MainlineManholeReview
  id
  projectId
  mhTypeId                (FK → AccessPointType, expected to be MH)
  mhId                    (string — the "X" in "MH X")
  promotionSourceId       (FK → MainlineReviewPromotionSource)
  chainSignature          (optional — sorted segment keys in the chain at
                           review time; used to detect when the chain has
                           changed and the review needs a revisit)
  resolutionId            (FK → MainlineReviewResolution)
  notes
  reviewedAt
  reviewedByUserId
  supersededAt            (set when an operator pushes past and the review
                           auto-unlocks)

MainlineReviewResolution  (lookup)
  id, code, label, isClosedResolution, sortOrder
  Values: dead_end / out_of_scope / top_of_line / junction_confirmed /
          follow_up_operator / investigate_scheduled

MainlineReviewPromotionSource (lookup)
  id, code, label, sortOrder
  Values: chain_terminus / operator_annotation / pm_manual
```

## Future bolt-ons (all additive, none load-bearing)

- **Operator-side "observed-but-uninspected connection" annotation.**
  The most important bolt-on — closes the sideline-at-junction gap
  without relying on external data. A field on the mainline entry
  where the operator records "I saw another pipe at this MH I
  didn't run"; promotes the MH to an automatic candidate.
- **GIS overlay comparison.** Import city GIS, compare to inspected
  graph, surface discrepancies as candidates. Advisory — operator
  findings win when they disagree.
- **Hand-curated MH / segment lists.** Same comparison pattern as
  GIS, different source. Advisory.
- **Pre-project planning tools.** PM-entered expected scope ahead
  of field work, feeds the operator's daily worklist. Advisory.
- **Hit-list dispatch integration.** `investigate_scheduled`
  reviews feed the operator's daily list; returning data
  auto-resolves the triggering candidates.
- **Cross-project boundary coordination.** Link `out_of_scope`
  reviews between adjacent projects.

## Out of scope

- Operator worklist / daily scheduling (separate concern)
- Lateral / branch / address completeness (see
  [`addresses-topology-completeness.md`](addresses-topology-completeness.md))
- Per-entry `resultCode` semantics (see
  [`result-code-semantics.md`](result-code-semantics.md))
- Project rollup reports (view layer, not model)
- External data comparison (covered as future bolt-ons above)
