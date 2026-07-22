---
implementedBy:
  - src/lib/infrastructure/pipe-tree/addresses.ts
  - src/lib/infrastructure/pipe-tree/helpers.ts
  - src/lib/infrastructure/pipe-tree/laterals.ts
  - src/lib/infrastructure/pipe-tree/mainline.ts
  - src/lib/infrastructure/pipe-tree/types.ts
stability: mixed
---

# Status & Diagnostics — the pipe-tree health primitive

Every entity in the pipe-tree query layer — Address, Lateral, Branch, Segment — exposes the same shape: a one-word aggregate **verdict**, a short human description, and a typed list of **diagnostics** for the issues behind that verdict. This doc is the primitive; other specs reference it.

> **Status: mixed.** The address side (Address / Lateral / Branch / Segment Status + their verdicts, diagnostic kinds, and `DiagnosticTarget` scopes) is **current** — built in `addresses.ts` / `helpers.ts` / `types.ts`. The **mainline aggregate** surface — `MainlineStatus`, `ManholeStatus`, their verdicts (`MainlineVerdict` / `ManholeVerdict`), the `Manhole*` / `Mainline*` diagnostic kinds, and the `chainId` / `manhole` `DiagnosticTarget` scopes — is **target-state, not built**. Today the mainline side exists only as `MainlineSegmentStatus` (per-segment, no chain/manhole aggregate). The mainline rows below describe the intended shape; see [`mainline-completeness.md`](mainline-completeness.md).

Nearest industry relatives: Kubernetes `.status.conditions[]` for aggregate-with-typed-conditions, LSP `Diagnostic[]` for per-issue shape + navigation, RFC 7807 / zod issues for typed error contracts.

Worked examples (case-by-case input/output walkthroughs that read as test oracles) live in [`status-diagnostics-examples.md`](status-diagnostics-examples.md).

## The shape

```ts
/** Generic entity status — every pipe-tree entity implements this. */
interface Status<V extends string, K extends string> {
  /** One-word aggregate verdict for row/header display. Per-entity enum. */
  status: V;
  /** Short human description matching `status`. For tooltips and sub-headers. */
  statusDescription: string;
  /** Every issue at this entity's scope. Self-owned only — children carry their own.
   *  The Address-level rollup flattens descendants (see "Rollup semantics"). */
  diagnostics: Diagnostic<K>[];
  /** Per-kind count precomputed for UI filters and badges. */
  diagnosticCounts: Partial<Record<K, number>>;
}

interface Diagnostic<K extends string> {
  /** Typed failure kind. Scope-specific; stable string enum. */
  kind: K;
  /** UI severity — for coloring and sort order. Not the same as `resolver`. */
  severity: "error" | "warning" | "info";
  /** Tagged-union reference to the failing entity. */
  target: DiagnosticTarget;
  /** Short procedural resolution hint. */
  resolution: string;
  /** Who owns the fix — routes review UIs vs. crew worklists. */
  resolver: "operator" | "pm" | "auto";
  /** Address-flat view only. Distinguishes local / inbound / outbound / tap-declared
   *  when a diagnostic is flattened onto an AddressStatus. Absent on per-entity surfaces. */
  ownership?: "local" | "inbound" | "outbound" | "tap-declared";
}

type DiagnosticTarget =
  // Address side
  | { scope: "address"; propertyId: number }
  | { scope: "building"; propertyId: number; name: string | null }
  | { scope: "lateral"; lateralKey: string }
  | { scope: "tap-declared-lateral"; propertyId: number; lateralId: string }
  | { scope: "branch"; branchKey: string }
  | { scope: "lateral-segment"; segmentKey: string; lateralKey: string }
  | { scope: "branch-segment"; segmentKey: string; branchKey: string }
  // Mainline side — only `mainline-segment` exists today (no `chainId`).
  | { scope: "mainline-segment"; segmentKey: string }
  // TARGET-STATE (land with the manhole-review workflow — see
  // mainline-completeness.md): { scope: "mainline"; chainId },
  // { scope: "manhole"; chainId; mhTypeId; mhId }, and a `chainId` on the
  // mainline-segment target. Not in the union today.
  // Entry — shared across sides
  | { scope: "entry"; entryId: number };

// Discovery-metadata refs — NOT Status objects. Live inside the declared
// pipe's Status as `declaringTaps[]` / `subBranchTaps[]`. See
// addresses-laterals-branches.md.
interface MainlineTapRef { /* ... */ }
interface BranchTapRef   { /* ... */ }
```

## Verdict vs. scope

**`status` is a data-integrity result. Scope modifiers (like obligation level) are separate.** Work-completion at any scope is a derived predicate combining the two — never just the verdict. For example, `AddressStatus.status === "complete"` means "no error-severity diagnostics," but a consumer asking "is this address done?" must also check `obligationLevel !== TapObligationLevel.nr` (NR addresses are out of scope and never contribute to work aggregates).

This orthogonality applies at every scope: an entity's verdict answers whether its data is internally consistent; separate fields on the entity (obligation level, promotion source, etc.) answer whether the entity is in scope for a given question. Consumers combine them via derived predicates, never by conflating them into a single field.

See [`addresses-topology-completeness.md`](addresses-topology-completeness.md) "NR (not requested)" for the canonical example of this separation.

## Severity vs. resolver

Two independent axes:

- **`severity`** drives UI presentation — `error` (red, blocks the verdict), `warning` (yellow, soft issue), `info` (informational, e.g. "pending review resolves to an edge"). Maps to visual treatment, not workflow.
- **`resolver`** drives workflow routing — `pm` issues appear on the PM review surface as actionable buttons; `operator` issues route to the crew worklist; `auto` issues resolve without human action (e.g. a query-layer re-derivation). Maps to the `pm-review-process.md` resolution table, not to color.

A `severity: "info"` diagnostic can still have `resolver: "pm"` (something the PM should look at even though it's not blocking) — the two don't collapse to a single "importance" axis.

## Verdict vocabulary

Core verdicts shared across scopes:

| Verdict           | Meaning                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------- |
| **complete**      | No `severity: "error"` diagnostics. The entity's obligations are met.                        |
| **incomplete**    | One or more `error` diagnostics not covered by a more specific verdict below.                |
| **not_started**   | Entity exists structurally but has no topology-contributing data yet (empty segments, etc.). |
| **pending_review**| Every `error` diagnostic has `resolver: "pm"` and is unblock-able via Accept/Reject/Flag.    |

Scope-specific verdicts extend the core set:

| Scope                   | Extends core with                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------ |
| Address                 | `unlinked`, `conflicted` (NR is a scope modifier on `obligationLevel`, not a verdict)          |
| Lateral                 | `unlinked`, `conflicted`                                                                         |
| Branch                  | `unlinked`, `conflicted`                                                                         |
| Lateral segment         | _(none — `VerdictCore` unmodified)_                                                              |
| Branch segment          | _(none — `VerdictCore` unmodified)_                                                              |
| Mainline segment        | _(none — `VerdictCore` unmodified)_                                                              |
| Mainline (chain)        | `fully_resolved` (mainline's "done" state; pending-review states use core `pending_review`, see `mainline-completeness.md`) |
| Manhole (mainline)      | `unreviewed_candidate`, `review_pending`, `review_closed` (see `mainline-completeness.md`; non-candidate manholes have no ManholeStatus at all — absence IS the state) |

Each entity's own `Verdict` type is the union of `Core | Extension`. Segments use `VerdictCore` directly — no segment-specific verdict extensions. The specific failure reason (`unpaired_continuation`, `all_attempts_failed`, `edge_blocked_by_pending_review`, `not_inspected`) lives in the segment's diagnostic kind, not the verdict. Consumers needing granularity read the diagnostic; consumers needing a one-word summary read the verdict.

The core verdict set:

```ts
type VerdictCore =
  | "complete"
  | "incomplete"
  | "not_started"
  | "pending_review";
```

Each entity-specific verdict is defined in the doc that owns that entity:

- `AddressVerdict` — [`addresses-topology-completeness.md`](addresses-topology-completeness.md) "Verdict enum"
- `LateralVerdict` / `BranchVerdict` — [`addresses-laterals-branches.md`](addresses-laterals-branches.md) "Shape"
- `LateralSegmentVerdict` / `BranchSegmentVerdict` / `MainlineSegmentVerdict` — [`continuation-pairing.md`](continuation-pairing.md)
- `MainlineVerdict` / `ManholeVerdict` — [`mainline-completeness.md`](mainline-completeness.md)

## The entity hierarchy

```text
Project
├─ AddressStatus[]                ← flat rollup of address descendants
│   ├─ LateralStatus[]            (declaringTaps: MainlineTapRef[], subBranchTaps: BranchTapRef[])
│   │   └─ LateralSegmentStatus[] (entries: LateralSegment[])
│   └─ BranchStatus[]             (declaringTaps: BranchTapRef[], subBranchTaps: BranchTapRef[])
│       └─ BranchSegmentStatus[]  (entries: BranchSegment[])
└─ MainlineStatus[]                ← flat rollup of mainline descendants
    ├─ MainlineSegmentStatus[]    (entries: MainlineSegment[], taps: MainlineTapRef[])
    └─ ManholeStatus[]             (review candidates per chain)
```

Every `*Status` in the tree is an identity-level pipe entity. Per-tap discovery metadata (`MainlineTapRef` / `BranchTapRef`) lives inside the declared pipe's Status — not as wrappers at the parent level. Conflict detection is uniform: `declaringTaps.length > 1`.

Two parallel top-level aggregates — one per side of the pipe tree. Each owns its own flat diagnostic view; each descendant carries its own scoped diagnostics for drill-in.

## Verdict precedence (per-scope)

The aggregate verdict is derived by walking a precedence ladder over the diagnostics. First matching row wins:

**Address** — see [`addresses-topology-completeness.md`](addresses-topology-completeness.md) "Status derivation."

**Lateral**:

| Priority | Condition                                       | Status           |
| -------- | ----------------------------------------------- | ---------------- |
| 1        | No diagnostics AND segments exist + contribute  | `complete`       |
| 2        | Any `conflicting_declarations`                  | `conflicted`     |
| 3        | Any `unlinked`                                  | `unlinked`       |
| 4        | Every error's `resolver === "pm"`               | `pending_review` |
| 5        | Segments exist but no topology-contributing path | `incomplete`    |
| 6        | No segments at all                              | `not_started`    |

**Branch**: same ladder, with `branch_` prefixes.

**LateralSegmentStatus / BranchSegmentStatus / MainlineSegmentStatus** — use `VerdictCore` unmodified. See [`continuation-pairing.md`](continuation-pairing.md) for the full ladder (verdict + matching diagnostic kind). Summary:

| Priority | Condition                                          | Verdict          |
| -------- | -------------------------------------------------- | ---------------- |
| 1        | Edge exists (accepted original OR accepted pair)   | `complete`       |
| 2        | Elected entries include `pending`, none `accepted` | `pending_review` |
| 3        | Unpaired continuation OR all attempts failed       | `incomplete`     |
| 4        | No elected entries                                 | `not_started`    |

**MainlineStatus** and **ManholeStatus** — see [`mainline-completeness.md`](mainline-completeness.md) for the derivation ladders. Both apply the common rule that `severity: "error"` diagnostics drive non-complete verdicts, with mainline-specific verdict extensions for chain review state and manhole review candidates.

## Rollup semantics

Each entity's `diagnostics[]` list contains **only its own scope's issues**. A LateralStatus doesn't duplicate its child segments' diagnostics in its own list — drilling into the lateral is how a consumer sees segment-level detail.

The **address-level flat view** is the exception. `AddressStatus.diagnostics[]` flattens every descendant's diagnostics into a single list, with `target` and `ownership` preserving the attribution. This is the single read-source for address-tab rendering, PM review queues, and filtering by error kind. Rationale: the most common UI question is "what's wrong at this address?" — re-walking the tree every time is wasteful and lossy.

Flattening rules:

- Every descendant diagnostic surfaces at the address with the same `kind`, `severity`, `resolution`, `resolver` (verbatim).
- `target` points at the real failing entity (the descendant), not at the address.
- `ownership` gets set based on the relationship:
  - `local` — entity lives at this address.
  - `inbound` — entity is a branch physically here whose chain roots elsewhere.
  - `outbound` — entity is a branch chain-rooted at a local lateral but destination is elsewhere.
  - `tap-declared` — a mainline tap declares a child (lateralId) that has no inspection yet.
- Dedupe by `(kind, target)` on the same address. An outbound branch's `endpoint_not_reached` diagnostic surfaces on the parent address (`ownership: "outbound"`) AND on the destination address (`ownership: "inbound"`) — on two separate AddressStatus objects, once each.

Per-entity consumers (drill-in UI for a specific lateral or segment) read `lateral.diagnostics` / `segment.diagnostics` directly — narrower lists, no ownership markers, no flattening.

## Per-scope kind enums

Each scope defines its own `DiagnosticKind` enum. The flat address view uses a prefixed union so a single `AddressDiagnosticKind` key set drives `diagnosticCounts`.

```ts
// Shared base across every pipe-type segment. Continuation-pairing
// produces these regardless of which pipe the segment is on.
type SegmentDiagnosticKindBase =
  | "not_inspected"
  | "unpaired_continuation"
  | "all_attempts_failed"
  | "edge_blocked_by_pending_review";

// Per-pipe-type kind aliases — today all three are identical to the
// base. Kept distinct so pipe-type-specific kinds can land later
// without a breaking rename.
type LateralSegmentDiagnosticKind  = SegmentDiagnosticKindBase;
type BranchSegmentDiagnosticKind   = SegmentDiagnosticKindBase;
type MainlineSegmentDiagnosticKind = SegmentDiagnosticKindBase;

/** Manhole — per-MH review candidate, member of a chain. */
type ManholeDiagnosticKind =
  | "unreviewed_candidate"         // terminus or promoted junction with no review row
  | "review_pending"               // review is `follow_up_operator` or `investigate_scheduled`
  | "chain_signature_changed";     // review exists but chain has since changed; needs revisit

// MainlineStatus has no native diagnostic kinds of its own — every
// chain-level issue comes from a descendant (a MainlineSegmentStatus
// or a ManholeStatus). `MainlineDiagnosticKind` below is the flat-view
// union, analogous to `AddressDiagnosticKind`.

type LateralDiagnosticKind =
  | "endpoint_not_reached"
  | "unlinked"
  | "conflicting_declarations";

type BranchDiagnosticKind =
  | "not_inspected"
  | "endpoint_not_reached"
  | "unlinked_direct"              // no tap anywhere declares this branch's triple
  | "unlinked_transitive"          // declaring tap exists, immediate parent is unlinked
  | "unlinked_rootless_chain"      // chain walks up but never reaches a lateral
  | "conflicting_declarations";

type BuildingDiagnosticKind = "foundation_not_reached";

type EntryDiagnosticKind = "pending_review";

/** Address-flat view — prefixed so a single key set drives counts + filters.
 *  "lateral_not_inspected" lives at address scope (no LateralStatus exists
 *  when a mainline tap declares a lateralId without an inspection).
 *  Segment kinds that surface on an address come from lateral + branch
 *  segments only; main segments surface on MainlineStatus, not address. */
type AddressDiagnosticKind =
  | `lateral_segment_${LateralSegmentDiagnosticKind}`
  | `branch_segment_${BranchSegmentDiagnosticKind}`
  | `lateral_${LateralDiagnosticKind}`
  | "lateral_not_inspected"
  | `branch_${BranchDiagnosticKind}`
  | `building_${BuildingDiagnosticKind}`
  | `entry_${EntryDiagnosticKind}`;

/** MainlineStatus flat view — every mainline-scope diagnostic for this chain. */
type MainlineDiagnosticKind =
  | `mainline_segment_${MainlineSegmentDiagnosticKind}`
  | `manhole_${ManholeDiagnosticKind}`
  | `entry_${EntryDiagnosticKind}`;
```

## Concrete Status types

Every entity implements `Status<V, K>` with its own verdict + kind enums. Structural fields are documented in each entity's home spec.

```ts
// Address side — see addresses-topology-completeness.md, addresses-laterals-branches.md
interface AddressStatus           extends Status<AddressVerdict,          AddressDiagnosticKind>          { /* structural */ }
interface LateralStatus           extends Status<LateralVerdict,          LateralDiagnosticKind>          { /* structural */ }
interface BranchStatus            extends Status<BranchVerdict,           BranchDiagnosticKind>           { /* structural */ }
interface LateralSegmentStatus    extends Status<LateralSegmentVerdict,   LateralSegmentDiagnosticKind>   { /* structural + entries: LateralSegment[] */ }
interface BranchSegmentStatus     extends Status<BranchSegmentVerdict,    BranchSegmentDiagnosticKind>    { /* structural + entries: BranchSegment[] */ }

// Mainline side — see mainline-completeness.md
interface MainlineStatus          extends Status<MainlineVerdict,         MainlineDiagnosticKind>         { /* structural + segments + manholes */ }
interface MainlineSegmentStatus   extends Status<MainlineSegmentVerdict,  MainlineSegmentDiagnosticKind>  { /* structural + entries: MainlineSegment[] + taps */ }
interface ManholeStatus           extends Status<ManholeVerdict,          ManholeDiagnosticKind>          { /* structural + review */ }
```

Per-entry row types (`LateralSegment`, `BranchSegment`, `MainlineSegment`) are plain data — not Status objects. Type aliases today (identical shapes) so pipe-type-specific fields can land without a breaking rename; see each home spec.

## Why this shape

The hierarchical diagnostic pattern gives every consumer the same contract:

- **Query layer** emits once; every downstream reads the same shape.
- **Review UIs** can list `diagnostics` as a flat checklist at any scope.
- **Filter UIs** group/count by `kind` via `diagnosticCounts`.
- **Corrective workflows** route by `resolver` and read `resolution` for the next step.
- **Drill-in UIs** navigate by `target` — click a diagnostic, jump to the entity.
- **Tests** assert on typed kinds + targets, not on prose messages that shift across refactors.

No more `fullyTraced: boolean` / `diagnostic: string | null` / re-walking children to build PM triage queues. One shape, every level, top to bottom.

## Out of scope

- **Presentation** — colors, icons, grouping order, i18n. Up to each UI surface.
- **History** — diagnostics are a snapshot of current state. Resolution audit trails live in `Event` (see [`../platform/audit.md`](../platform/audit.md)).
- **Entry-level state detail** — the effective-state matrix (`accepted`/`rejected`/`pending`) is a per-entry concern owned by [`pm-review-process.md`](pm-review-process.md). EntryDiagnosticKind only surfaces the `pending_review` case at higher scopes; there's no `EntryStatus` wrapper because the matrix IS the entry's state.
- **Action entries** — `cleanout_request`, `jetting_request`, `customer_access`, etc. are separate action/request surfaces (`project-actions.ts`), not rule violations. They don't appear in diagnostics.
