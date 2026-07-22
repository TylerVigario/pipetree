# Election — Worked Examples

Case-by-case worked walkthroughs for the query-time election rule in [`election.md`](election.md). Each case is a precise input/output pair — readable as a test oracle. The orientation table is for fast scanning; the detailed cases give exact scope keys and which entry the rule marks `elected: true`.

## Orientation

| #                                                          | Shape                                                | Tier     | Rule exercised                                      |
| ---------------------------------------------------------- | ---------------------------------------------------- | -------- | --------------------------------------------------- |
| [1](#case-1--newest-wins-within-scope)                     | Two attempts, same scope                             | Lateral  | Newest `createdAt` wins                             |
| [2](#case-2--originals-and-continuations-elect-separately) | Original + continuation, same physical segment       | Lateral  | `isContinuation` splits the scope                   |
| [3](#case-3--lateral-direction-preserves-scope)            | `M→F` + `F→M` on same lateral                        | Lateral  | Directional segment-key (forward/reverse separate)  |
| [4](#case-4--mainline-direction-normalizes)                | `MH1→MH2` + `MH2→MH1`                                | Mainline | Normalized segment-key (forward/reverse collapse)   |
| [5](#case-5--pm-reject-implicitly-re-elects)               | Three attempts, newest QC-rejected                   | Lateral  | Rejected entries filtered before election           |
| [6](#case-6--segment-key-edit-re-buckets-on-next-read)     | PATCH changes `toId`                                 | Lateral  | Query-time re-derivation handles scope migration    |
| [7](#case-7--different-pipe-systems-never-compete)         | Sewer `MH 5` + storm `MH 5`                          | Mainline | `pipeSystem` splits the scope                       |

## Case 1 — Newest wins within scope

The simplest configuration. Two `LateralInspection` rows describe the same physical lateral segment; the rule picks the newer one.

```text
Input (same scope: projectId=10, pipeSystem=sewer, propertyId=42, lateralId="L1", from="M", to="F", isContinuation=false)
  entry A: createdAt = 2026-05-10T09:00:00Z, resultCode = unsuccessful
  entry B: createdAt = 2026-05-12T14:30:00Z, resultCode = success

Expected
  A.elected = false
  B.elected = true
```

## Case 2 — Originals and continuations elect separately

`isContinuation` splits the election bucket. The original-attempt election and the continuation election are independent — both buckets pick their own newest.

```text
Input (same physical segment: projectId=10, propertyId=42, lateralId="L1", from="M", to="F")
  entry A: isContinuation = false, createdAt = 2026-05-10T09:00:00Z, resultCode = unsuccessful
  entry B: isContinuation = false, createdAt = 2026-05-11T09:00:00Z, resultCode = unsuccessful
  entry C: isContinuation = true,  createdAt = 2026-05-12T14:30:00Z, resultCode = success

Expected
  A.elected = false          (older original)
  B.elected = true           (newest original)
  C.elected = true           (sole continuation, wins its own bucket)
```

Both `B` and `C` are elected. The pipe segment now has two canonical entries — the original-attempt election and the continuation election — and [`continuation-pairing.md`](continuation-pairing.md) decides whether they pair into a complete edge.

## Case 3 — Lateral direction preserves scope

For lateral and branch segments, `from → to` is part of the election scope. Forward (`M → F`) and reverse (`F → M`) live in different buckets and each elect independently. A physical lateral segment can have up to four elected entries simultaneously.

```text
Input (same lateral: projectId=10, propertyId=42, lateralId="L1")
  entry A: from=M, to=F, isContinuation=false, createdAt=2026-05-10T09:00:00Z, resultCode=success
  entry B: from=F, to=M, isContinuation=false, createdAt=2026-05-11T09:00:00Z, resultCode=success
  entry C: from=M, to=F, isContinuation=true,  createdAt=2026-05-12T09:00:00Z, resultCode=success
  entry D: from=F, to=M, isContinuation=true,  createdAt=2026-05-13T09:00:00Z, resultCode=success

Expected
  A.elected = true   (sole forward-original)
  B.elected = true   (sole reverse-original)
  C.elected = true   (sole forward-continuation)
  D.elected = true   (sole reverse-continuation)
```

Continuation-pairing then unifies forward + reverse via its directional-OR-reversed-key partner match (see [`continuation-pairing.md`](continuation-pairing.md) "Direction is independent").

## Case 4 — Mainline direction normalizes

On the mainline tier, `normalizeSegmentKey` sorts the from/to endpoints lexically before bucketing. Forward and reverse share one bucket — a physical mainline segment has at most TWO elected entries (original + continuation, reversal already collapsed).

```text
Input (same mainline: projectId=10, pipeSystem=sewer)
  entry A: from=MH 1, to=MH 2, isContinuation=false, createdAt=2026-05-10T09:00:00Z
  entry B: from=MH 2, to=MH 1, isContinuation=false, createdAt=2026-05-11T09:00:00Z

Expected
  A.elected = false   (older within the normalized bucket)
  B.elected = true    (newest within the normalized bucket — even though direction differs)

Underlying bucket key: "MH:1→MH:2" (lexical sort of "MH:1" vs "MH:2"; both entries map to the same key)
```

## Case 5 — PM Reject implicitly re-elects

QC-rejected entries are filtered out at the query level _before_ election runs. The newest non-rejected entry in scope wins automatically — there's no explicit "re-elect" action.

```text
Input (same scope: projectId=10, propertyId=42, lateralId="L1", from="M", to="F", isContinuation=false)
  entry A: createdAt=2026-05-10T09:00:00Z, qcStatus=null,                  resultCode=unsuccessful
  entry B: createdAt=2026-05-11T09:00:00Z, qcStatus=null,                  resultCode=success
  entry C: createdAt=2026-05-12T09:00:00Z, qcStatus=QcStatus.rejected,     resultCode=success

Expected
  C.elected = false   (filtered before election — doesn't exist to the rule)
  B.elected = true    (newest non-rejected)
  A.elected = false
```

PM action: a Reject on `C` requires no further write to promote `B`. The next read of `getLateralStatuses` re-runs election with `C` filtered out; `B` becomes the canonical entry.

## Case 6 — Segment-key edit re-buckets on next read

Election scope is recomputed on every read. A PATCH that changes `fromId` or `toId` moves the entry into a different scope; the old scope's runner-up automatically becomes elected, and the new scope re-elects to include the moved entry.

```text
State before PATCH
  Scope ("M → F" on L1):
    entry A: createdAt=2026-05-10, elected=true (sole entry)
  Scope ("M → CO 1" on L1):
    entry B: createdAt=2026-05-11, elected=true (sole entry)

PATCH /api/submissions/123/lateral-inspection/A
  body: { toId: "CO 1" }   # changes A's scope from "M → F" to "M → CO 1"

State after PATCH (no other writes)
  Scope ("M → F" on L1):     (now empty)
  Scope ("M → CO 1" on L1):
    entry A: createdAt=2026-05-10
    entry B: createdAt=2026-05-11

Expected (next read of getLateralStatuses)
  Scope ("M → CO 1"):
    A.elected = false   (older within the new bucket)
    B.elected = true    (newest)
```

No sibling-row maintenance happened during the PATCH — election re-derivation handles it.

## Case 7 — Different pipe systems never compete

`pipeSystem` is part of every election scope. A sewer manhole `MH 5` and a storm manhole `MH 5` are completely separate election pools even if their id strings collide.

```text
Input (same project, same MH ids, different systems)
  entry A: pipeSystem=sewer, from=MH 5, to=MH 6, createdAt=2026-05-10T09:00:00Z
  entry B: pipeSystem=storm, from=MH 5, to=MH 6, createdAt=2026-05-11T09:00:00Z

Expected
  A.elected = true   (sole sewer entry)
  B.elected = true   (sole storm entry)
```

Each system's chain graph is built independently from its own elected entries.
