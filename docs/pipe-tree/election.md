---
implementedBy:
  - src/lib/infrastructure/pipe-tree/laterals.ts
  - src/lib/infrastructure/pipe-tree/mainline.ts
  - src/app/(dashboard)/projects/[id]/page.tsx
  - src/app/(dashboard)/projects/[id]/pipe-tree-view.tsx
stability: current
---

# Election

Query-time primitive: for each pipe segment in a project, which inspection entry is the canonical run? Used by every completeness model — mainline, lateral, branch — and by display derivations.

Worked examples (case-by-case input/output walkthroughs that read as test oracles) live in [`election-examples.md`](election-examples.md).

## The rule

**Newest `createdAt` in scope wins.**

No stored column, no write-time maintenance, no PM re-elect action. Election is recomputed on every read from the `createdAt` timestamp Prisma sets at insert.

## Scope

A segment's election scope is a composite key. Only entries with identical scope keys compete for election.

Pipe type is encoded by the typed child table itself — mainline
inspections live in `MainlineInspection`, laterals in
`LateralInspection`, branches in `BranchInspection`. The query
layer reads each table independently, so entries of different pipe
types are never in the same election pool to begin with; there's no
pipe-type column to discriminate on.

| Field             | Always in scope | Mainline | Lateral | Branch  |
| ----------------- | :-------------: | :------: | :-----: | :-----: |
| `projectId`       |       ✓         |          |         |         |
| `pipeSystem`      |       ✓         |          |         |         |
| `fromType+Id`   |       ✓         |          |         |         |
| `toType+Id`     |       ✓         |          |         |         |
| `isContinuation`  |       ✓         |          |         |         |
| `propertyId`      |                 |          |    ✓    |    ✓    |
| `lateralId`       |                 |          |    ✓    |    ✓    |
| `branchId`        |                 |          |         |    ✓    |

`propertyId` is the FK to the `Property` aggregate; address tuple
identity (`houseNumber + streetName`) is dereferenced via that FK
rather than carried inline on the election scope.

`building` is **not** in election scope. Per
[`addresses-laterals-branches.md`](addresses-laterals-branches.md)
Rule 3, `lateralId` is unique per Property — two `LateralInspection`
rows at the same `(propertyId, lateralId)` describe the same physical
pipe regardless of which `building` label each one carries, so they
must compete for election (newest wins). Building is per-row context
(which structure the lateral serves) but never identity-discriminating.

The directional segment key (`from → to`) and `isContinuation` together split the scope. Original attempts and continuations on the same physical segment live in different buckets and elect independently. **For lateral / branch**, direction is preserved in the scope — a physical segment can have up to four canonical entries simultaneously (forward-original, forward-continuation, reverse-original, reverse-continuation). [`continuation-pairing.md`](continuation-pairing.md) then unifies forward + reverse via its directional-OR-reversed-key partner match.

**For mainline**, direction is normalized at the segment-bucket level
via `normalizeSegmentKey` (`MH1→MH2` and `MH2→MH1` share one bucket),
so a physical mainline segment has at most TWO canonical entries
(original + continuation; reversal already collapsed). Continuation
pairing on the mainline side just walks the bucket — partner search
needs no from/to comparison because the bucket is already physically
scoped. See [`continuation-pairing.md`](continuation-pairing.md)
"Per-pipe-type nuances" for the corresponding partner-lookup detail.

`pipeSystem` in scope means sewer and storm never compete even when ids collide (two different systems can both have an `MH 5`).

## Effect

Once the scope is determined, election is a one-line derivation:

```text
elected = argmax(createdAt) over { entries in scope }
```

Implemented as `markElected` in [`laterals.ts`](../../src/lib/infrastructure/pipe-tree/laterals.ts) (used for lateral + branch segments) and inline in [`mainline.ts`](../../src/lib/infrastructure/pipe-tree/mainline.ts) for mainline segments. Both stamp `elected: true` on the winner in their in-memory result set.

## Rejected entries don't elect — and that's how PM "re-elect" works

QC-rejected entries are filtered out at the query level before election runs — see the `OR: [{ qcStatus: null }, { qcStatus: { not: QcStatus.rejected } }]` clauses in `laterals.ts` and `mainline.ts`. A PM-rejected entry can't be the canonical run; the newest non-rejected entry in scope becomes canonical automatically.

This is how PM "re-elect" works implicitly: rejecting the wrong entry promotes whatever came before. No explicit re-election action exists.

## Why query-time and not stored

Earlier designs stored an `electedOn` column updated at write time. That model collapsed when:

- A PM re-election needed to flip without losing the original operator intent.
- A segment-key edit (PATCH changes `fromId`, say) moved an entry between scopes — requiring sibling updates in two scopes per edit.
- Forward-vs-continuation collision needed careful scope discrimination.

Query-time election dodges all three. The scope is recomputed on every read, so segment-key edits automatically re-group entries into their new scope. No write-time maintenance. No sibling demotion. Correctness is a pure function of current row state.

## Where this is used

- **Lateral / branch completeness** — `laterals.ts` elects per scope, then passes elected segments through the topology filter and reachability checks.
- **Mainline chain graph** — `mainline.ts` elects per MH↔MH segment before chain-graph construction.
- **Route visualization** — elected entries feed the main-route and side-line pathfinding in [`pipe-tree-view.tsx`](../../src/app/(dashboard)/projects/[id]/pipe-tree-view.tsx).
- **Continuation pairing** — the edge-inclusion check in [`continuation-pairing.md`](continuation-pairing.md) reads the elected originals and continuations across the relevant scopes.
