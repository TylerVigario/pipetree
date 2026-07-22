# Continuation Pairing — Worked Examples

Case-by-case worked walkthroughs for the segment-pairing rule in [`continuation-pairing.md`](continuation-pairing.md). Each case is a precise input/output pair — readable as a test oracle. The orientation table maps each case to the verdict-derivation ladder; the detailed cases give the elected entries on a segment and the resulting `SegmentStatus` shape (`status`, `statusDescription`, `diagnostics`, `diagnosticCounts` — the `Status<V, K>` fields).

All cases assume election has already run and QC-rejected entries are already filtered out. Effective state below is the operator-level result code mapped through `effectiveState`: `success → accepted`, `questionable → pending`, `unsuccessful → rejected` (the function deliberately collapses operator-`unsuccessful` and PM-`rejected` into one state — both contribute nothing). PM Accept maps a `questionable` entry's effective state to `accepted` without changing the underlying `resultCode`.

## Orientation

| #                                                         | Original-attempt elected state | Continuation elected state | Status           | Kind                             |
| --------------------------------------------------------- | ------------------------------ | -------------------------- | ---------------- | -------------------------------- |
| [1](#case-1--accepted-original-alone)                     | accepted                       | _(none)_                   | `complete`       | _(none)_                         |
| [2](#case-2--continuation-pair-same-direction)            | rejected                       | accepted (same direction)  | `complete`       | _(none)_                         |
| [3](#case-3--continuation-pair-reversed-direction)        | rejected (`M→F`)               | accepted (`F→M`)           | `complete`       | _(none)_                         |
| [4](#case-4--unpaired-continuation)                       | _(none)_                       | accepted                   | `incomplete`     | `unpaired_continuation`          |
| [5](#case-5--all-attempts-failed)                         | rejected                       | rejected                   | `incomplete`     | `all_attempts_failed`            |
| [6](#case-6--pending-review-blocks-the-edge)              | pending                        | _(none)_                   | `pending_review` | `edge_blocked_by_pending_review` |
| [7](#case-7--no-elected-entries-at-all)                   | _(none)_                       | _(none)_                   | `not_started`    | `not_inspected`                  |

## Case 1 — Accepted original alone

The happy path. One original-attempt entry succeeded; no continuation needed.

```text
Input (segment "M → F" on lateral L1, propertyId=42)
  elected entries:
    entry A: isContinuation=false, effectiveState=accepted

Expected LateralSegmentStatus
  status:            "complete"
  statusDescription: "Complete — edge contributed"
  diagnostics:       []
  diagnosticCounts:  {}

  (providesEdge(A, [A]) returns true)
```

## Case 2 — Continuation pair, same direction

Original attempt failed partway. Operator drove the crawler to the stop point, zeroed footage, and ran a fresh recording from there. The continuation matches the original's `from → to` direction (same-end pickup, less common but valid).

```text
Input (segment "M → F" on lateral L1, propertyId=42)
  elected entries:
    entry A: isContinuation=false, from="M", to="F", effectiveState=rejected
    entry B: isContinuation=true,  from="M", to="F", effectiveState=accepted

Expected LateralSegmentStatus
  status:            "complete"
  statusDescription: "Complete — edge contributed"
  diagnostics:       []
  diagnosticCounts:  {}

  (providesEdge(B, [A, B]) returns true — partner lookup for B finds an
   original-attempt with key "M→F" OR "F→M"; matches A.)
```

## Case 3 — Continuation pair, reversed direction

Original attempt failed. Operator pulled out, drove to the opposite access point, and pushed the crawler back toward the original entry point (opposite-end pickup — traditional reversal). The continuation's `from → to` is the reverse of the original's.

```text
Input (segment "M → F" on lateral L1, propertyId=42)
  elected entries:
    entry A: isContinuation=false, from="M", to="F", effectiveState=rejected
    entry B: isContinuation=true,  from="F", to="M", effectiveState=accepted

Expected LateralSegmentStatus
  status:            "complete"
  statusDescription: "Complete — edge contributed"
  diagnostics:       []
  diagnosticCounts:  {}

  (providesEdge(B, [A, B]) returns true — partner lookup for B finds an
   original-attempt with key "F→M" OR "M→F"; matches A via the reversed-direction match.)
```

Both Case 2 and Case 3 produce identical output. Direction of the continuation is incidental; what matters is the pairing.

## Case 4 — Unpaired continuation

A continuation is elected and successful, but no original-attempt entry exists on this segment. The continuation claims to be completing work that has no record of being started — operator-correctable at entry time (either it was misclassified or the original was lost).

```text
Input (segment "M → F" on lateral L1, propertyId=42)
  elected entries:
    entry B: isContinuation=true, effectiveState=accepted
  (no isContinuation=false entry exists for this segment in either direction)

Expected LateralSegmentStatus
  status:            "incomplete"
  statusDescription: "Unpaired continuation"
  diagnostics: [{
    kind:       "unpaired_continuation",
    severity:   "error",
    resolver:   "operator",
    resolution: "Reject the standalone continuation if the claim is wrong; otherwise crew adds an original-attempt entry.",
    target:     { scope: "lateral-segment", segmentKey: "4:M→5:F", lateralKey: "42|L1" }
  }]
  diagnosticCounts: { unpaired_continuation: 1 }

  (providesEdge(B, [B]) returns false — B is a continuation with no
   original-attempt partner; B alone cannot contribute an edge.)
```

## Case 5 — All attempts failed

Every elected entry on the segment has effective state `rejected` (operator marked them unsuccessful and no PM Accept overrode). No edge. Original + continuation both failed.

```text
Input (segment "M → F" on lateral L1, propertyId=42)
  elected entries:
    entry A: isContinuation=false, effectiveState=rejected
    entry B: isContinuation=true,  effectiveState=rejected

Expected LateralSegmentStatus
  status:            "incomplete"
  statusDescription: "All attempts failed"
  diagnostics: [{
    kind:       "all_attempts_failed",
    severity:   "error",
    resolver:   "operator",
    resolution: "Accept an unsuccessful entry if ground truth; otherwise crew re-inspects.",
    target:     { scope: "lateral-segment", segmentKey: "4:M→5:F", lateralKey: "42|L1" }
  }]
  diagnosticCounts: { all_attempts_failed: 1 }

  (providesEdge returns false for every elected entry on this segment.)
```

## Case 6 — Pending review blocks the edge

At least one elected entry has effective state `pending` (operator marked it `questionable`, PM hasn't reviewed yet) and no entry is already `accepted`. The segment is unresolved until a PM acts — verdict surfaces as `pending_review` rather than a definitive incomplete.

```text
Input (segment "M → F" on lateral L1, propertyId=42)
  elected entries:
    entry A: isContinuation=false, effectiveState=pending   (operator marked questionable)

Expected LateralSegmentStatus
  status:            "pending_review"
  statusDescription: "Pending PM review"
  diagnostics: [{
    kind:       "edge_blocked_by_pending_review",
    severity:   "error",
    resolver:   "pm",
    resolution: "PM Accepts or Rejects the pending entry — review unblocks the edge or reveals the true state.",
    target:     { scope: "lateral-segment", segmentKey: "4:M→5:F", lateralKey: "42|L1" }
  }]
  diagnosticCounts: { edge_blocked_by_pending_review: 1 }

  (providesEdge(A, [A]) returns false — A is pending, not accepted.)
```

PM Accept on A flips its effective state to `accepted` → next read produces Case 1's `complete` status.
PM Reject on A filters it before election → next read produces Case 7 (no elected entries left, segment is `not_started`).

## Case 7 — No elected entries at all

The segment is declared (a parent lateral or tap-declared lateralId points at it) but no inspection has touched it yet — or every entry that existed was QC-rejected.

```text
Input (segment "M → F" on lateral L1, propertyId=42)
  elected entries: []   (segment is declared by lateral L1 but unobserved)

Expected LateralSegmentStatus
  status:            "not_started"
  statusDescription: "Not inspected"
  diagnostics: [{
    kind:       "not_inspected",
    severity:   "error",
    resolver:   "operator",
    resolution: "Operator inspects the segment.",
    target:     { scope: "lateral-segment", segmentKey: "4:M→5:F", lateralKey: "42|L1" }
  }]
  diagnosticCounts: { not_inspected: 1 }

  (providesEdge has no input — no elected entries on this segment.)
```

The five conditions in cases 1–5/6/7 are mutually exclusive — exactly one applies to any given segment. The priority numbering in [`continuation-pairing.md`](continuation-pairing.md) "Verdict derivation — mutually exclusive ladder" is for readability; `deriveSegmentVerdict` in `helpers.ts` evaluates the cheapest checks first and produces identical outcomes because the conditions can't overlap.
