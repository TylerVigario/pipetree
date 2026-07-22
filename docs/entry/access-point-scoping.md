---
implementedBy:
  - src/app/api/projects/[id]/access-point-ids/route.ts
  - src/app/api/projects/[id]/pipe-ids/route.ts
  - src/app/(dashboard)/submissions/[id]/use-access-point-ids.ts
  - src/app/(dashboard)/submissions/[id]/use-pipe-ids.ts
  - src/app/(dashboard)/submissions/[id]/entries/shared.tsx
stability: current
---

# Access Point ID Scoping

How the access-point ID suggestion dropdown derives its list. The operator types a from/to access point (e.g. MH 280, CO 1, F); the dropdown suggests IDs that already exist in the project so the operator can pick from known values or create new ones. A second endpoint, `/api/projects/{id}/pipe-ids`, applies the same model to the pipe-identifier inputs (lateralId, branchId).

## Principle: address is the only filter

The system's job for ID suggestions is to surface every plausibly-relevant ID at an address and let the operator pick. Operators already hold the rest of the context — which lateral they're at, which structure on the property, whether this is a fresh inspection or a resume — in their heads. Anything the system tries to "be smart about" past the address is just hiding IDs the operator probably wanted.

Concretely, only two filters scope a suggestion query:

- **The address**, identified by `propertyId` on lateral / branch contexts. Mainline contexts have no address; their suggestions are project-wide.
- **`pipeSystem`** to keep sewer and storm IDs separate (different physical networks).

That's it. Pipe type, building, entry type — none of them scope what the operator sees in the dropdown. Carryforward fills in the address and other defaults from the previous entry so the explicit-typing burden stays low (see [`carryforward.md`](carryforward.md)).

**Identity is the propertyId, not the address tuple.** The form holds a resolved `propertyId: number` in state (eagerly created via `POST /api/projects/{id}/properties` when the operator picks the address — see `entry-form.md` "Access points"). All suggestion queries scope by that id; no `houseNumber + streetName` round-trip on every keystroke.

## Scoping parameters

Every suggestion query is scoped by a combination of:

| Parameter | When sent | Purpose |
| --- | --- | --- |
| `projectId` | Always | All suggestions are project-scoped |
| `type` | Always | `AccessPointType` enum value (e.g. `MH`, `CO`, `F`) — only shows IDs for the selected type |
| `pipeSystem` | Inspection / action entries | `PipeSystem` enum value (`sewer` / `storm`) — prevents cross-system ID bleed. Notes omit this. |
| `propertyId` | Lateral / branch contexts | Address-scopes the suggestions. Resolved by AddressInput before the form ever sends a query. |

The `useAccessPointIds` hook also takes a `pipe: PipeType` argument but does NOT forward it on the wire — it's used purely client-side to decide whether to send `propertyId` (mainline omits it). Pipe type is otherwise implicitly encoded server-side by which typed child tables the endpoint queries.

**Mainline entries never send `propertyId`.** MH numbers are project-wide, not address-scoped. Lateral and branch entries always send `propertyId` — a CO at one Property is different from a CO at another, and the form blocks submit until the address is resolved.

`building` is intentionally not part of the scope. Multiple structures at one address (Main House, ADU, detached unit) typically share physical access points — one CO serves the property, not each building — so narrowing by building would hide legitimate IDs. The `building` field still lives on entries and taps because individual rows need to record which structure they describe; it's just not a basis for filtering ID suggestions. The address is.

## Query sources

The API (`/api/projects/{id}/access-point-ids`) queries two sources and merges:

### 1. Direct entries

Distinct `fromId` and `toId` values from the typed inspection
children that carry them. Address-scoped queries filter by
`propertyId` directly on `LateralInspection` and `BranchInspection`
(both have a `propertyId` column — no `Property` join needed).
Project-scoped (mainline) queries walk `MainlineInspection`,
`MainlineJettingRequest`, `MainlineJetting`, plus
`TrafficControlRequest`'s single `accessId`. Each child table
implicitly scopes by pipe type — there's no separate `pipe`
column.

For `AccessPointType.B` specifically, the address-scoped query is also unioned
with distinct `branchId` values from `BranchInspection` rows at
the propertyId — see [ID inheritance](#id-inheritance).

### 2. Connection IDs (lateral/branch only)

When `propertyId` is present, also queries `Tap` rows whose **own** `propertyId` matches **OR** whose **parent entry's** `propertyId` matches it (where parent entry = the lateral / branch inspection that owns the tap). The OR is what makes cross-address branches work — see [Cross-address branches](#cross-address-branches) below.

- If the requested type is `AccessPointType.B` (branch), includes the tap's `branchId`
- Otherwise, includes the parent entry's `fromId` / `toId` when their type matches the requested type

This surfaces IDs from mainline / lateral inspections that declared taps relevant to the propertyId — the operator sees the MH numbers from the mainline run that found this lateral, even before any lateral inspection exists, plus branch IDs that originate or land at the address.

## ID inheritance

A lateral or branch and the tap that discovered it share **one identifier**, not two. The lateral pipe at "3304 W Tiger" called L1 is the same L1 that appears as a tap on the upstream mainline run. The branch at "3318 W Tiger" called B1 is the same B1 that was recorded as a tap during L1's inspection at "3304 W Tiger". The inspection inherits its identifier from the discovery point — there is no parallel-track numbering.

Concretely, the same string lives in two places:

- `Tap.lateralId` (on a parent inspection's tap row) ↔ `LateralInspection.lateralId` (on the lateral's own inspection row)
- `Tap.branchId` (on a parent inspection's tap row) ↔ `BranchInspection.branchId` (on the branch's own inspection row)

This is why the suggestion query for `AccessPointType.B` reads from **both** sources — the `Tap` rows (already covered by Connection IDs) and the `branchId` column on `BranchInspection` (added to Direct entries above). Either source on its own would miss cases where the operator created the inspection without a corresponding tap, or recorded a tap without yet inspecting the destination.

### Pipe-identifier suggestions

The Lateral / Branch input fields on the entry form aren't access-point pickers — they're plain text inputs for the pipe's own identifier. They have their own suggestion endpoint, `/api/projects/{id}/pipe-ids`, which returns distinct values for the requested column at the requested address:

| `pipe` | Source columns |
| --- | --- |
| `PipeType.lateral` | `lateralId` across every typed child that carries it (lateral / branch inspections + every lateral/branch action child) at scope ∪ `Tap.lateralId` (taps whose own or parent's `propertyId` matches scope) |
| `PipeType.branch` | `branchId` across every typed child that carries it (branch inspection + every branch action child) at scope ∪ `Tap.branchId` (taps whose own or parent's `propertyId` matches scope) |

"Any typed child at scope" includes inspection and action entries — anything with the column set. A `lateralJettingRequest` at propertyId 42 with `lateralId: "L1"` surfaces "L1" as a pipe-id suggestion at that address even before the lateral inspection or any tap exists, consistent with the address-is-the-only-filter principle.

The same own-OR-parent `propertyId` join from Connection IDs applies, so cross-address branches surface from both addresses, and a lateral identifier established by a mainline tap is visible at the destination address before any lateral inspection exists. The client hook is `usePipeIds`; the suggestion-aware text input is `IdInput`.

## Cross-address branches

A branch tap discovered during a parent inspection may designate a destination address different from where it was found. When this happens, the branch effectively **lives at both Properties** for ID-suggestion purposes:

- The destination Property (where the branch entry's own `propertyId` points) — direct entries match here, and `Tap` rows landing here (matched by `tap.propertyId`) surface the branch.
- The parent Property (where the parent inspection was performed — lateral inspection for a direct branch, branch inspection for a sub-branch, identified by the parent inspection's `propertyId`) — `Tap` rows discovered here surface the same branch via the parent-entry-`propertyId` join in the Connection IDs query.

This bidirectional visibility means an operator at either address sees the branch in their suggestions, which keeps the address-flat numbering coherent across the cross-address link.

## Sibling entry merging

The form merges IDs from other entries in the current submission (sibling entries) into the API-derived suggestion list, scoped to the same context as the consuming form. This avoids waiting for the next debounced API fetch for IDs the operator has just typed elsewhere in the same submission.

**Same-scope rule.** A sibling ID merges only when its scope matches the consuming form's scope:

- **Mainline-shaped contexts** (`MainlineInspection`, `MainlineJettingRequest`, `MainlineJetting`, `TrafficControlRequest`) are project-scoped (`scope = null`). They merge siblings whose own scope is also `null` — other mainline-shaped entries' from / to / accessId values. They do NOT merge from address-scoped sibling entries (a lateral inspection's CO 1 is a different node).
- **Address-scoped contexts** (`LateralInspection`, `BranchInspection`) carry the form's `propertyId` as scope. They merge siblings whose scope is the same `propertyId` — other inspections at this same Property. They do NOT merge from mainline-shaped siblings (different scope) or from siblings at other addresses (a lateral at 3304 W Tiger doesn't suggest IDs from a lateral at 3306 W Tiger).
- **Cross-address branch tap branchIds** are tagged with the **tap's** `propertyId`, not the parent inspection's — they surface in the destination address's sibling pool, not the parent's. Same propagation rule as the API-side `Tap` reverse-lookup (see [Cross-address branches](#cross-address-branches)).

This way a lateral inspection picking from `M → ?` at one address sees the F / CAP / CO IDs that another lateral inspection at the same address typed seconds ago, without an API round-trip — but does not see CO 1 from another address.

The sibling pool itself comes from `deriveSiblingAccessPointIds` in `submission-editor.tsx`. Each sibling carries `{ type, id, pipeSystem, propertyId }` (where `type` is an `AccessPointType` enum value and `pipeSystem` is a `PipeSystem` enum value); the consuming form filters by all three (matching scope plus matching type + system) before merging into the API-derived list. The merge is purely additive — it never removes a value the API would have surfaced.

## UX contract

The input (`AccessPointInput`) is a type picker + free-text ID field:

- **Type picker**: dropdown of access point types filtered by pipe type + system
- **ID field**: text input with suggestion dropdown. Suggestions are filtered as the operator types. Free-text is always accepted — if the typed value doesn't match an existing suggestion, a "Use X" option appears
- **Enter**: commits the first matching suggestion if any match, otherwise commits the typed value
- **Escape**: reverts to the previous value

New IDs are created by typing them — no separate "create" flow. The ID enters the project's vocabulary immediately and appears in future suggestions for the same scope.

The pipe-identifier inputs (`IdInput`) follow the same UX contract minus the type picker — they're always for a specific column (`lateralId` or `branchId`).

## Cache

A module-level cache (`idCache`) persists across component instances within the session, keyed by all scoping parameters. Prevents redundant API calls when the same scope is queried multiple times (e.g. switching between entries at the same address). Both `useAccessPointIds` and `usePipeIds` have their own caches with the same lifecycle.

## Out of scope

- **Access point type definitions** — see `AccessPointType` + `AccessPointTypeMeta` in [`src/lib/enum-metadata.ts`](../../src/lib/enum-metadata.ts) for the enum + per-type behavioral metadata; [`access-points.ts`](../../src/lib/access-points/access-points.ts) keeps the formatting + per-pipe applicability helpers derived from that metadata.
- **Access point classification** (terminal / junction / etc.) — see [`addresses-topology-completeness.md`](../pipe-tree/addresses-topology-completeness.md)
