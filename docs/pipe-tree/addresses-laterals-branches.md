---
implementedBy:
  - src/lib/infrastructure/pipe-tree/addresses.ts
  - src/lib/infrastructure/pipe-tree/laterals.ts
  - src/lib/infrastructure/pipe-tree/helpers.ts
  - src/lib/infrastructure/pipe-tree/types.ts
  - src/lib/submissions/entries/shared.ts
  - src/components/ui/address-input.tsx
stability: current
---

# Data Identity — How Entries and Taps Group in the Pipe Tree

Programmer's reference for the rules that bind inspection entries
to taps in the pipe-tree query layer. Load-bearing for anyone
writing seed data, imports, or the query layer itself. Conceptual
vocabulary (address, building, lateral, branch, mainline, topology
hierarchy) lives in
[`addresses-topology-completeness.md`](addresses-topology-completeness.md).

## Rules

Post-CTI, taps and address-bearing inspections both FK to the same
`Property` row. Matching is FK equality on `propertyId`, not string
comparison across independent copies of the address tuple.

### Tap → inspection chain

The topology is a tree anchored at each mainline:

- **Mainline tap → lateral.** `tap.entryId` = the mainline
  inspection that discovered the tap. The tap anchors a lateral.
- **Branch tap → branch.** `tap.entryId` = either a **lateral
  inspection** (direct branch off the lateral) or a **branch
  inspection** (sub-branch off another branch). Both cases produce
  a `BranchInspection` row; the only difference is whether the
  parent inspection is a lateral or a branch. There is no separate
  "sub-branch" entry type — sub-branches are branches whose parent
  inspection is itself a branch.

Depth is unlimited in the schema. A project with L1 → B1 → B2 → B3
is three levels of branch inspection under one lateral; each level
is just a `BranchInspection` row whose parent tap's `entryId` points
at the previous level's inspection.

### Structural invariant

No separate "sub-branch" entry type exists because the tap chain
already encodes the distinction. What a dedicated type would buy us
(the guarantee that every branch ultimately connects to a lateral
and every lateral to a mainline) is stated instead as an invariant
that the query layer can verify by walking the chain:

1. Every `MainlineTap` row has `entryId` pointing at a
   `MainlineInspection`.
2. Every `LateralInspection` has a `MainlineTap` declaring it
   (matched on `(propertyId, lateralId)` per Rule 1). A lateral
   without one is the **Lateral unlinked** case — see the Unlinked
   section at the end of this doc.
3. Every `BranchInspection` has a `Tap` declaring it (matched on
   `(propertyId, lateralId, branchId)` per Rule 2). That tap's
   `entryId` points at either a `LateralInspection` (direct branch)
   or another `BranchInspection` (sub-branch). A branch without one
   is the **Branch unlinked** case.
4. Walking `tap.entryId` recursively from any `BranchInspection`
   terminates at a `LateralInspection` — the **chain root**. The
   chain root's `(propertyId, lateralId)` matches `tap.lateralId`
   for every tap in the chain (that's why `tap.lateralId` is
   described as "chain-root lateral's id" — constant throughout).

A helper `chainRoot(branchInspection) → LateralInspection` in the
query layer walks this chain. Any query that needs to attribute
coverage or roll up completion to a lateral uses it. Depth is
incidental to callers; they get the root lateral and stop.

### Query-layer data shape — address-first

The public API of the pipe-tree query layer is
`getAddressStatuses(projectId) → Map<propertyId, AddressStatus>`.
**Addresses are the organizing unit** — everything the app operates
on (operator workflow, PM review, reports, the Addresses tab itself)
works per-property. Laterals and branches are *detail within* an
address, not the primary surface.

This is a deliberate shift away from the previous lateral-first model
where branches hung off their parent lateral (even cross-address
branches, which duplicated as "attached to parent + also inbound at
destination"). Every bug in the sub-branch / cross-address / unlinked
space has traced back to forcing lateral-first structure onto
address-first reality. The new rule: a branch lives at its
destination address, full stop. The parent relationship is metadata.

#### Shape

Every entity below implements the `Status<V, K>` primitive from [`status-diagnostics.md`](status-diagnostics.md) — same `status` / `statusDescription` / `diagnostics` / `diagnosticCounts` fields everywhere, with scope-specific verdict and kind enums.

Verdict enums for `LateralStatus` and `BranchStatus` (`AddressVerdict` lives in [`addresses-topology-completeness.md`](addresses-topology-completeness.md); segment verdicts in [`continuation-pairing.md`](continuation-pairing.md)):

```ts
type LateralVerdict = VerdictCore | "unlinked" | "conflicted";
type BranchVerdict  = VerdictCore | "unlinked" | "conflicted";
```

Derivation ladder for both — unlike `AddressStatus` (which uses a flat diagnostic view), lateral/branch compute their verdict from a **blockers set** combining self-diagnostics with non-complete segment diagnostics. This ensures segment-level `pending_review` / `incomplete` states correctly bubble up without requiring the entity to flatten segments into its own diagnostics list.

```ts
// Pseudocode for LateralVerdict / BranchVerdict derivation:
const blockers = [
  ...self.diagnostics.filter(d => d.severity === "error"),
  ...self.segments.filter(s => s.status !== "complete").flatMap(s => s.diagnostics),
];

if (blockers.some(b => b.kind.endsWith("_conflicting_declarations"))) return "conflicted";
if (blockers.some(b => /_unlinked(_|$)/.test(b.kind)))                return "unlinked";
if (blockers.length === 0) {
  return self.segments.length === 0 ? "not_started" : "complete";
}
if (blockers.every(b => b.resolver === "pm"))                         return "pending_review";
return "incomplete";
```

Table form — first matching row wins:

| Priority | Condition (over the blockers set)                                                                | Status           |
| -------- | ------------------------------------------------------------------------------------------------ | ---------------- |
| 1        | Any blocker's `kind` ends in `_conflicting_declarations`                                         | `conflicted`     |
| 2        | Any blocker's `kind` matches `_unlinked` or `_unlinked_*`                                        | `unlinked`       |
| 3        | `blockers.length === 0` AND `segments.length > 0` (every segment is `complete`)                  | `complete`       |
| 4        | `blockers.length === 0` AND `segments.length === 0` (no data at all)                             | `not_started`    |
| 5        | Every blocker has `resolver: "pm"`                                                               | `pending_review` |
| 6        | Otherwise                                                                                        | `incomplete`     |

Key detail: a segment in `pending_review` contributes its `edge_blocked_by_pending_review` diagnostic (resolver: pm) to the blockers set, so a lateral whose segments are all pending-review with no self-errors correctly resolves to `pending_review`. The vacuous-truth problem of "every error has resolver: pm" on an empty set is avoided because blockers = empty short-circuits to `complete` / `not_started` at priority 3/4.

```ts
interface AddressStatus extends Status<AddressVerdict, AddressDiagnosticKind> {
  property: PropertyRef;

  // Structural primitives at this address — the pipes, not their discovery metadata.
  // Both are identity-level Status objects; declaring-tap info lives inside each.
  // Unlinked is a verdict, not a collection — an unlinked lateral sits in
  // `laterals[]` with `status: "unlinked"`; an unlinked branch sits in
  // `branches[]` with `status: "unlinked"`. Consumers filter by status.
  laterals: LateralStatus[];             // every lateral at this property (linked or unlinked)
  branches: BranchStatus[];              // every branch physically at this address (linked or unlinked)

  // Building roster — first-class. Every structure at this address that
  // uses the sewer needs a foundation-to-mainline (F→M) path, composed
  // from the laterals + branches above. One entry per building in the
  // roster; `null` name = implicit default building on single-structure
  // lots. `hasF` is evaluated independently per building via graph BFS
  // over the inspections anchored at that building.
  buildings: BuildingStatus[];

  // Obligation
  obligationLevel: TapObligationLevel | null;  // strictest across mainline taps; null = unlinked

  // Inherited from Status<AddressVerdict, AddressDiagnosticKind>:
  //   status, statusDescription, diagnostics, diagnosticCounts
  // The diagnostics list is the FLAT view — every descendant's issues
  // flattened here with target + ownership markers. Per-descendant
  // diagnostics live on their own Status objects.
}

interface LateralStatus extends Status<LateralVerdict, LateralDiagnosticKind> {
  key: string;                           // lateralKey: `${propertyId}|${lateralId}`
  property: PropertyRef;
  building: string | null;
  lateralId: string;
  totalDistance: number;
  segments: LateralSegmentStatus[];

  // Declaring-tap context — how this lateral was declared (and how many
  // times). Normally 1 mainline tap; >1 = conflicting declarations error.
  declaringTaps: MainlineTapRef[];

  // Sub-branches tee'd directly off this lateral (by tap, not chain-walked).
  // Sub-sub-branches live on BranchStatus.subBranchTaps recursively.
  subBranchTaps: BranchTapRef[];

  // Obligation level that drives this lateral's evaluation (terminal
  // set, foundation-connection waiver, etc.). `TapObligationLevel`
  // enum values: `full` / `pl` / `nr`. Derived by strictest-wins
  // across `declaringTaps[].obligationLevel` (rank order
  // `full > pl > nr` per `TapObligationLevelLabel` iteration in
  // `src/lib/enum-metadata.ts`). Denormalized here so segment +
  // diagnostic derivation doesn't walk back to taps.
  obligationLevel: TapObligationLevel;

  // Inherited: status, statusDescription, diagnostics, diagnosticCounts
  //   diagnostics here are lateral-scope ONLY (unlinked, endpoint_not_reached,
  //   conflicting_declarations). Segment-level issues live on segments[].
}

interface BranchStatus extends Status<BranchVerdict, BranchDiagnosticKind> {
  key: string;                           // branchKey: `${propertyId}|${lateralId}|${branchId}`
  property: PropertyRef;                 // destination — where the branch physically lives
  lateralId: string;
  branchId: string;
  totalDistance: number;
  segments: BranchSegmentStatus[];

  // Declaring-tap context — normally 1, >1 = conflicting declarations error.
  // Each entry carries parent inspection id + chain-root for rendering and
  // the "register another building" rule.
  declaringTaps: BranchTapRef[];

  // Sub-branches tee'd directly off this branch inspection.
  subBranchTaps: BranchTapRef[];

  // Obligation level that drives this branch's evaluation.
  // `BranchTapObligationLevel` enum values: `requested` (default —
  // branch must be traced) / `not_requested`. Derived by
  // strictest-wins across `declaringTaps[].obligationLevel`
  // (`requested` wins over `not_requested` — if any declarer demands
  // it, the branch is owed). Denormalized here so segment +
  // diagnostic derivation doesn't walk back to taps.
  obligationLevel: BranchTapObligationLevel;

  // Inherited: status, statusDescription, diagnostics, diagnosticCounts
}

interface LateralSegmentStatus extends Status<LateralSegmentVerdict, LateralSegmentDiagnosticKind> {
  key: string;                           // directional segment key
  fromType: AccessPointType; fromId: string;
  toType: AccessPointType;   toId: string;
  pipeSystem: PipeSystem | null;
  distance: number;
  entries: LateralSegment[];

  // Inherited from parent LateralStatus.obligationLevel — propagated
  // so continuation-pairing + terminal-set logic is self-contained
  // per segment.
  obligationLevel: TapObligationLevel;

  // Inherited: status, statusDescription, diagnostics, diagnosticCounts
  //   LateralSegmentVerdict = VerdictCore unmodified (complete | incomplete |
  //     not_started | pending_review). Specific segment failure reason lives
  //     in the diagnostic kind — see continuation-pairing.md.
}

interface BranchSegmentStatus extends Status<BranchSegmentVerdict, BranchSegmentDiagnosticKind> {
  key: string;
  fromType: AccessPointType; fromId: string;
  toType: AccessPointType;   toId: string;
  pipeSystem: PipeSystem | null;
  distance: number;
  entries: BranchSegment[];

  // Inherited from parent BranchStatus.obligationLevel.
  // `not_requested` segments bypass Rule 2 entirely.
  obligationLevel: BranchTapObligationLevel;

  // Inherited: status, statusDescription, diagnostics, diagnosticCounts
}

// Per-entry rows — plain data (not Status objects). Type aliases today
// (identical shapes) kept distinct so pipe-type-specific fields can land
// without a breaking rename.
interface LateralSegment {
  id: number; submissionId: number;
  elected: boolean; createdAt: Date;
  isContinuation: boolean;
  resultCode: ResultCode | null; qcStatus: QcStatus | null;
  distance: number | null;
  // ...plus operator/date/notes/files
}

interface BranchSegment {
  id: number; submissionId: number;
  elected: boolean; createdAt: Date;
  isContinuation: boolean;
  resultCode: ResultCode | null; qcStatus: QcStatus | null;
  distance: number | null;
  // ...plus operator/date/notes/files
}

// Discovery-metadata refs — these describe HOW a pipe was declared.
// Live inside the declared pipe's Status (not as wrappers at AddressStatus).

interface MainlineTapRef {
  id: number;                            // Tap row id
  parentMainlineEntryId: number;         // mainline inspection that recorded the tap
  parentMainlineSegmentKey: string;      // "MH X → MH Y" key
  location: number;                      // ft along the mainline
  building: string | null;               // building the lateral serves at this tap
  obligationLevel: TapObligationLevel;   // `full` / `pl` / `nr`
}

interface BranchTapRef {
  id: number;                            // Tap row id
  parentInspectionId: number;            // the lateral OR branch inspection that discovered this tap
  parentPropertyId: number;              // property where the parent inspection lives
                                         // (may equal the declared branch's property.id or differ for cross-address)
  parentBuilding: string | null;         // parent inspection's building — drives the "register another building" rule
  chainRootLateralKey: string | null;    // `lateralKey` of the chain-root lateral; null when chain is rootless (unlinked)
  location: number;                      // ft along the parent inspection's run
  building: string | null;               // building the branch serves at this tap
  obligationLevel: BranchTapObligationLevel;
                                         // `requested` (default — branch must be traced)
                                         // `not_requested` (operator flagged as out-of-scope — excluded from full-trace + roster)
                                         // See "Branch tap obligation" in addresses-topology-completeness.md.
}
```

#### What's gone

- **`LateralStatus.branchTaps`** — branches aren't structurally attached to laterals. Code that wants "branches under lateral L1" iterates `AddressStatus.branches` and filters by `branch.declaringTaps[].chainRootLateralKey === L1.key`.
- **`AddressStatus.inboundCrossAddressBranches`** — merged into `branches`. A cross-address branch is a `BranchStatus` in `branches` with at least one `declaringTap.parentPropertyId !== property.id`.
- **`BranchTap` as a top-level AddressStatus member** — there's no wrapper between `AddressStatus` and its child Status objects. Every child at every level is an identity-level `*Status` object; per-tap discovery metadata lives inside the Status as `declaringTaps[]` (and `subBranchTaps[]` for children one declares). This standardizes with the mainline side (`MainlineSegmentStatus.taps` is the `MainlineTapRef` entry declaring each tap) and makes the Conflicting-declarations rule trivial: `declaringTaps.length > 1`.

#### What each shape answers

| Question | Field |
|---|---|
| What laterals are at this address? | `addr.laterals` |
| What branches are at this address? | `addr.branches` |
| Which branches are from my own laterals vs inbound? | filter `addr.branches` where `branch.declaringTaps.every(t => t.parentPropertyId === addr.property.id)` vs. not |
| What are the sub-branches directly tee'd off this branch? | `branch.subBranchTaps` (returns tap refs; resolve each to the declared BranchStatus via its `parentInspectionId`) |
| Which branches are unlinked? | `addr.branches.filter(b => b.status === "unlinked")` — or `addr.diagnosticCounts["branch_unlinked_direct"] + addr.diagnosticCounts["branch_unlinked_transitive"] + addr.diagnosticCounts["branch_unlinked_rootless_chain"]` for a count |
| Which laterals are unlinked? | `addr.laterals.filter(l => l.status === "unlinked")` — or `addr.diagnosticCounts["lateral_unlinked"]` |
| Is this lateral / branch conflicted? | `declaringTaps.length > 1` (or equivalently, `status === "conflicted"`) |
| How do I walk a branch's chain? | repeatedly resolve `declaringTaps[0].parentInspectionId` via an `entryId → inspection` index the query layer provides |

#### Why this (over the previous flat-on-lateral model)

The previous flat model put every branch in a chain under the
chain-root lateral's `branchTaps`, using `parentInspectionId` for
chain detail. That killed the recursive-data bug class but kept the
"branches live on laterals" framing — which creates friction for:

- Cross-address branches (one tap, two representations)
- Sub-branches on unlinked parents (no chain-root lateral to attach to)
- Sub-branches whose declaring tap's target has no inspection (the
  "discovered but not traced" case, now for a rootless chain — fell
  through previous logic)

Address-first makes each branch a first-class citizen of its
destination address. Cross-address, sub-branch, and unlinked cases
all collapse to "what property is this branch physically at? what
inspection discovered it?"

#### Internal composition

The query-layer internals fetch Prisma rows for `lateralInspection`,
`branchInspection`, and `tap` per-project, run election, and compose the
`Map<propertyId, AddressStatus>` output. This lives in `addresses.ts` —
`getAddressStatuses` is the authoritative per-address primitive (roster
derivation, both completeness checks, branch routing, unlinked/conflict
detection, diagnostic emission); it builds on the lateral/branch election
and segment grouping in `laterals.ts`.

1. **Mainline tap ↔ lateral inspection match** on
   `(propertyId, lateralId)`. Both rows FK to the same Property.
   The mainline tap's `propertyId` is the lateral's address; the
   lateral inspection's `propertyId` is the lateral's address —
   same row because Property is find-or-create per project per
   address tuple.
2. **Branch tap ↔ branch inspection match** on
   `(propertyId, lateralId, branchId)`. The branch tap's `propertyId`
   is the **destination address**, which may differ from the parent
   inspection's `propertyId` (cross-address branch).
3. **`lateralId` is unique per Property.** A school's 5 building
   laterals share one Property and use `L1`–`L5`, not 5 separate
   `L1`s disambiguated by building labels. `L1` always refers to
   the same physical pipe within one Property; `L1` at property 12
   is a different pipe from `L1` at property 15.
4. **`branchId` is flat per Property.** If L1 at a property has
   B1-B3, L2 at the same property starts at B4. Scoped to the
   destination Property the branch actually lives at, not the
   parent lateral's Property.
5. **Building is per-inspection context, not per-Property identity.**
   A multi-structure address (Main House + ADU, or units A/B/C) is
   one Property — one physical lot, one Google Place, one coord
   pair. The `building` qualifier lives on the inspections and taps
   that anchor at the Property: `LateralInspection.building =
   "Main House"` for the main house's lateral, `Tap.building =
   "ADU"` for a branch tap going to the ADU.
   `BuildingStatus[]` is derived at query time by collecting
   distinct `building` values from the inspections + taps anchored
   at a Property. Same Property row, multiple buildings rolling up
   inside it.
   The implicit unnamed default building is represented as `null`;
   per-inspection writes coerce `""` → `null` so downstream readers
   only ever see one shape.

   Property is keyed by `(projectId, streetName, houseNumber)` —
   building is not part of the tuple. This makes the Property table
   match Google's view (one Place per physical lot) and lets
   `placeId` be genuinely unique per Property.

## Tap table shape

`Tap` FKs to `Property` — no denormalized address columns. Same
Property row the address-bearing typed children at that address
reference.

**Mainline tap** (`branchId IS NULL`, attached to a mainline
inspection entry, anchors a lateral):

```text
entryId             → the mainline inspection this tap lives on
submissionId        → denormalized for project-wide tap queries
projectId           → denormalized (same)
propertyId          → the lateral's Property (address + lat/lng
                      live there)
building            → null on single-structure properties; building
                      name when this tap anchors a specific
                      building's lateral on a multi-structure lot
lateralId           → "L1", "L2", … unique per Property
branchId            → null
location            → ft along the mainline
obligationLevel     → TapObligationLevel: full / pl / nr (defaults
                      to full); strictest across taps at a Property
                      wins
```

**Branch tap** (`branchId IS NOT NULL`, attached to a **lateral or
branch** inspection entry, anchors a branch):

```text
entryId          → the inspection that discovered this tap.
                   Lateral inspection id for a direct branch;
                   branch inspection id for a sub-branch. Same
                   column, two shapes — dereference via the
                   SubmissionEntry row to know which.
submissionId     → denormalized
projectId        → denormalized
propertyId       → DESTINATION Property (may differ from the parent
                   inspection's propertyId — that's the cross-address
                   signal)
building         → destination building name (or null for the
                   default building); independent of the parent
                   inspection's building
lateralId        → the CHAIN-ROOT lateral's ID (constant across an
                   entire chain: a direct branch and every sub-branch
                   under it all share the same "L" that the chain
                   tees off from).
branchId         → "B1", "B2", … unique per DESTINATION Property,
                   flat across the address regardless of chain depth
                   (per Rule 4)
location         → ft along the PARENT INSPECTION's run. For a direct
                   branch: ft along the parent lateral. For a
                   sub-branch: ft along the parent branch.
```

**Same-address branch** (common): `tap.propertyId ===
parentInspection.propertyId`. **Cross-address branch**:
`tap.propertyId !== parentInspection.propertyId`. The FK
mismatch IS the cross-address signal; no string-equality check.
"parentInspection" here is whatever the tap's `entryId` points at —
a lateral inspection for a direct branch, a branch inspection for a
sub-branch.

## Why flat per-address branch IDs

Interconnection is the deciding factor. Two cases the flat model
handles naturally:

- **Within an address:** a side restroom branch off L1 can
  physically tee into the cafeteria's grease line off L2. With
  flat IDs the join is "B3 joins B7" — one namespace. With
  per-lateral scoping, every cross-lateral join carries permanent
  qualification noise like `L1.B3 joins L2.B2`.
- **Across addresses:** a branch on 3306 reached via 3304's L1 is
  identified as `B1 at 3306`. Per-lateral scoping would need a
  qualifier (`L1.B1`) referring to a lateral that doesn't exist at
  3306 — a lie. Flat per-destination-address works naturally.

Trade-off: operators must glance at the destination's existing
branches to pick the next free number. A few seconds of friction
at creation time, paid once per branch.

## Quick reference — writing inspection data

Checklist for programmatic data creation (seed, imports, tests).
Every address-bearing entry takes a `propertyId: number` directly.
Production form-side resolution happens via `POST /api/projects/{id}/properties`
(wraps `resolveProperty`); seeds and tests call `resolveProperty(tx,
projectId, address)` themselves to get the same id, where `address` is
`{ houseNumber, streetName, placeId, latitude, longitude }` — no
`building`. Building travels separately on the inspection or tap
that needs it.

1. **Mainline inspection** — `from`/`to` MH IDs, system, distance,
   result code. No property of its own.
2. **Mainline taps** — one Tap row per lateral served by this
   main. `tap.propertyId` is the resolved id for the lateral's
   address. Plus `building` (null for single-structure lots, name
   for multi-structure), `lateralId`, `location`, `obligationLevel`.
3. **Lateral inspection** — `propertyId` is the same id as the
   mainline tap pointing at it (resolve the address once, reuse).
   `building` matches the tap's `building`. `lateralId` matches the
   tap's `lateralId`. Plus `from`/`to` access points (typically
   `M → F` / `M → CAP` / `M → PL`, or split runs like
   `M → CO 1` + `CO 1 → F`).
4. **Branch taps on the lateral** — one Tap row per branch
   discovered during the lateral inspection. `tap.entryId` =
   the lateral inspection's id. `tap.propertyId` is the resolved
   id for the **destination** address (not necessarily the parent
   lateral's). `tap.building` is the destination building
   (independent of the parent's building). `tap.lateralId` =
   the chain-root lateral's id (same as the parent lateral's id
   here, since the parent IS the root). `tap.branchId` = new flat
   id unique within the destination Property.
5. **Branch inspection** — `entryType = EntryType.branch_inspection`.
   `propertyId` matches the branch tap's destination propertyId.
   `building` matches the branch tap's `building`. `lateralId` +
   `branchId` match the branch tap.
6. **Sub-branch taps on a branch inspection** — one Tap row per
   sub-branch discovered during a branch inspection. Same shape as
   step 4 but `tap.entryId` = the branch inspection's id (not a
   lateral's). `tap.lateralId` = the chain-root lateral's id (copied
   forward from the parent branch inspection — constant across the
   chain). `tap.branchId` = new flat id unique within the
   destination Property. `location` is ft along the parent branch.
7. **Sub-branch inspection** — same shape as step 5 (another
   `BranchInspection` row). The only structural difference from a
   direct branch inspection is that its discovering tap's `entryId`
   points at a branch, not a lateral. Depth can nest arbitrarily.

The write helpers in
[`src/lib/submissions/entries/`](../../src/lib/submissions/entries)
take `propertyId` as input; they don't resolve addresses themselves.
`resolveProperty` lives in `entries/shared.ts` — its production
caller is the `/properties` API endpoint; seeds and test factories
import it directly. Either way, the FK consistency is automatic
because every caller routes through the same find-or-create logic.

A child inspection with no parent declaration surfaces as
**Unlinked** on the Addresses tab — one rule, two scopes:

- **Lateral unlinked** (UI label: "No mainline tap"): a `LateralInspection`
  exists at `(propertyId, lateralId)` but no mainline `Tap` row
  declares the pair.
- **Branch unlinked** (UI label: "Unlinked branch"): a `BranchInspection`
  exists at `(propertyId, lateralId, branchId)` but **its chain doesn't
  terminate at a declared parent**. Three distinct kinds (emitted as
  separate `Diagnostic.kind` values so PMs see which case they're
  resolving):
  1. **`branch_unlinked_direct`** — no tap anywhere declares this
     branch's triple. `declaringTaps: []`.
  2. **`branch_unlinked_transitive`** — a tap declares this branch, but
     the tap's `entryId` points at another branch inspection that is
     itself unlinked. `declaringTaps` is non-empty but its single entry's
     parent chain walks into an unlinked parent.
  3. **`branch_unlinked_rootless_chain`** — the chain walks up through
     declaring taps but never reaches a lateral inspection.
     `declaringTaps[0].chainRootLateralKey === null`.

  All three land the BranchStatus in `AddressStatus.branches[]` at the
  branch's destination with `status: "unlinked"`. The separate kinds
  drive different resolutions: direct wants a new parent tap; transitive
  resolves when the parent's unlinkage resolves; rootless_chain needs the
  chain's topmost inspection to gain a mainline-tap declaration (or a PM
  override on one of the chain nodes).

  A branch whose chain-root lateral is itself unlinked still counts as
  a lateral unlinkage, not a branch unlinkage — `declaringTap.lateralId`
  is there, the lateral just has no mainline tap.

Unlinked children surface on `AddressStatus.diagnostics` with `kind: "lateral_unlinked"` or one of the three `branch_unlinked_*` kinds, and contribute to the `status: "unlinked"` verdict when no higher-priority issue (`conflicted`) is present. See
[`addresses-topology-completeness.md`](addresses-topology-completeness.md)
"Unlinked — child with no declaring parent (0 matches)"
for the full rule and resolution paths (retroactive tap correction,
re-inspect parent, mainline redo, or PM override).
