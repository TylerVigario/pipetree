---
implementedBy:
  - src/app/api/submissions/[id]/address-notes/
  - src/app/api/submissions/[id]/branch-cleanings/
  - src/app/api/submissions/[id]/branch-cleanout-installs/
  - src/app/api/submissions/[id]/branch-cleanout-requests/
  - src/app/api/submissions/[id]/branch-inspections/
  - src/app/api/submissions/[id]/branch-jetting-requests/
  - src/app/api/submissions/[id]/branch-jettings/
  - src/app/api/submissions/[id]/customer-accesses/
  - src/app/api/submissions/[id]/drafts/
  - src/app/api/submissions/[id]/lateral-cleanings/
  - src/app/api/submissions/[id]/lateral-cleanout-installs/
  - src/app/api/submissions/[id]/lateral-cleanout-requests/
  - src/app/api/submissions/[id]/lateral-inspections/
  - src/app/api/submissions/[id]/lateral-jetting-requests/
  - src/app/api/submissions/[id]/lateral-jettings/
  - src/app/api/submissions/[id]/mainline-inspections/
  - src/app/api/submissions/[id]/mainline-jetting-requests/
  - src/app/api/submissions/[id]/mainline-jettings/
  - src/app/api/submissions/[id]/notes/
  - src/app/api/submissions/[id]/repair-requests/
  - src/app/api/submissions/[id]/traffic-control-requests/
  - src/app/api/places/details/route.ts
stability: current
---

# Entry storage (class-table inheritance)

How `SubmissionEntry` data is split across the database via class-table
inheritance: a thin base table plus one child table per concrete entry
type.

Goals:

- Every column is `NOT NULL` unless it's genuinely optional for that
  entry type. Database enforces it; not application code.
- Adding a new entry type is local: one new child table, one new
  schema, one new write-path branch. No new nullable column on a
  table read by every other type.
- Election + audit + photo + draft-finalize logic stays centralized
  on the base table — they don't care about the entry kind.

Non-goals:

- Eliminating `entryType` as a discriminator. CTI keeps it.
- Moving address fields to a shared Address table. Each child holds
  its own copy where the type requires one. Sharing reads cleanly
  but writes become a 2-table dance for every address change; not
  worth it at this scale.
- Splitting `Inspection` into one table. There IS a single shared
  shape across mainline/lateral/branch (segment endpoints, pipe
  system, distance, result), but lateral and branch carry address +
  lateral/branch IDs while mainline does not. Three child tables
  with overlapping columns is cleaner than one nullable-laden table
  - extra join tables.

## Base table

`SubmissionEntry` keeps only what every type needs — identity,
audit, election ordering, and the project denorm. Nothing nullable
except `notes`.

| Column            | Type                | Notes                              |
| ----------------- | ------------------- | ---------------------------------- |
| `id`              | int PK              | Autoincrement                      |
| `submissionId`    | int FK → Submission | Cascade delete                     |
| `projectId`       | int FK → Project    | Denormalized from submission       |
| `entryType`       | enum `EntryType`    | Discriminator. NOT NULL.           |
| `sortOrder`       | int                 | Display + insertion order          |
| `notes`           | text NULL           | Free-form. Optional on every type. |
| `createdAt`       | timestamp           | Election ordering — newest wins    |
| `updatedAt`       | timestamp           |                                    |

`notes` stays on base because every type accepts an optional note.

**PM-workflow columns live on the inspection typed children**, not
on base. Only the three inspection types
(`MainlineInspection`, `LateralInspection`, `BranchInspection`)
carry `qcStatus`, `qcNotes`, `videoReceivedBy/At`,
`mapUpdatedBy/At`. Action entries (jetting, cleaning, requests,
notes) don't go through QC and don't carry video/map verification.
The accept / qc / verify routes dispatch reads + writes to the
typed child by `entryType`. `qcReviewedBy/At` are not stored —
the `Event` row (action `submission_entry_accepted` /
`submission_entry_rejected` for status transitions, or
`submission_entry_updated` for notes-only edits) carries the
history. See "PM verification columns" further down.

## EntryType enum values

Every concrete entry type that has a structurally distinct shape
gets its own `EntryType` enum value + child table. There is no
separate pipe-type column on any entry row — the entry type IS the
pipe type. This means inspections AND the four pipe-discriminated
action types (jetting_request, jetting, cleaning, repair_request)
split into mainline / lateral pairs.

```text
EntryType.mainline_inspection
EntryType.lateral_inspection
EntryType.branch_inspection
EntryType.customer_access
EntryType.mainline_jetting_request
EntryType.lateral_jetting_request
EntryType.branch_jetting_request
EntryType.mainline_jetting
EntryType.lateral_jetting
EntryType.branch_jetting
EntryType.lateral_cleaning
EntryType.branch_cleaning
EntryType.lateral_cleanout_request
EntryType.branch_cleanout_request
EntryType.lateral_cleanout_install
EntryType.branch_cleanout_install
EntryType.traffic_control_request
EntryType.repair_request
EntryType.note
EntryType.address_note
```

`cleaning` is the catch-all for non-jetter cleanup work — flex shaft
for local blockages, sewer bladder for client-concern flushes, etc.
It's never performed on mainline (the jetter is the mainline tool),
so there's no `mainline_cleaning`. The `cleaningMethod` enum
distinguishes between the specific tools used.

The base table doesn't carry any pipe-type column. The `PipeType`
enum stays around as a label source for UI grouping (e.g. "All
mainline actions") and as the segment-key component on
`Tap.lateralId` / `branchId`, but no `SubmissionEntry` row carries
a pipe-type field — the typed child table itself is the
discriminator.

Tradeoff explicitly accepted: changing an entry's type means
deleting the previous child row + inserting into the new child table
within a transaction (base row + id stays). The UI prevents this in
normal use by routing the operator to the right type tile before
they enter data. Type swaps after data entry are rare and the
transaction cost is acceptable for the predictability win across the
rest of the codebase.

## Property

Project-scoped address aggregate. Every address-bearing entry FKs
to a row here instead of inlining address columns. Two wins:

- Address corrections propagate to every entry pointing at the
  property — no hand-editing prior entries.
- Google Places `Details` calls become a cache hit after the first
  use of a `placeId` in a project — see "Caching behavior" below.

Cross-project property history and a global address book are out
of scope (deferred to v3 alongside global canonicalization). Property
is project-scoped here.

| Column        | Type      | Notes                                              |
| ------------- | --------- | -------------------------------------------------- |
| `id`          | int PK    | autoincrement                                      |
| `projectId`   | int FK    | NOT NULL                                           |
| `houseNumber` | text      | NOT NULL                                           |
| `streetName`  | text      | NOT NULL — stored normalized via `normalizeStreet` |
| `placeId`     | text NULL | Google Places id; null on manual-pin fallback      |
| `latitude`    | float     | NOT NULL                                           |
| `longitude`   | float     | NOT NULL                                           |

Two unique indexes:

- `@@unique([projectId, placeId])` — primary identity when Google
  has the address. One Property per Place per project.
- `@@unique([projectId, streetName, houseNumber])` — fallback
  identity for manual-pin addresses with no `placeId`.

`building` does **not** appear on Property — see [`addresses-laterals-branches.md`](../pipe-tree/addresses-laterals-branches.md) Rule 5 for why building lives on inspections + taps.

### Find-or-create on every address-bearing write

Property resolution is **eager and form-side**. The
`AddressInput` component POSTs to
`/api/projects/{id}/properties` the moment the operator confirms
an address (Places autocomplete pick or manual pin save), and the
form holds the returned `propertyId` in its state. Subsequent
per-type entry POSTs / PATCHes carry `propertyId: number` on the
wire and skip resolution entirely.

The endpoint wraps `resolveProperty(tx, projectId, address)` in
`entries/shared.ts`:

1. If the operator picked an autocomplete result (`placeId` known)
   → look up `Property where (projectId, placeId)`; create on miss.
2. Otherwise (manual pin, no `placeId`) → look up
   `Property where (projectId, streetName, houseNumber)`; create on
   miss.

Both paths return the Property `id` the form stores. `building`
is per-row context (inspection / tap), not part of Property
identity, so `resolveProperty` does not take a `building` argument.

Per-type write modules (`entries/<type>.ts`) **do not call
`resolveProperty`**. The `/properties` endpoint is its only
production caller; tests + seed scripts call it directly via
their own helpers.

### `placeId` backfill on tuple match

When path #1 misses but path #2 hits an existing Property whose
`placeId` is NULL, the API layer **upgrades** that row by writing
the now-known `placeId` onto it. This catches the case where a
manual-pin address later shows up in Google's autocomplete — the
existing Property gets cached for future Place Details calls
without splitting it into a duplicate row.

### Caching behavior

The `/api/places/details` endpoint reads through `Property` as a
read-only cache for Google Places coordinates. Cache key is
`(projectId, placeId)`; the cache is populated as a side effect of
Property creation, never invalidated, and never crosses project
boundaries.

#### Lookup contract

`GET /api/places/details?placeId=X&projectId=P`

1. If `projectId` is supplied AND a `Property where (projectId,
   placeId)` exists → return its `latitude` / `longitude`. No Google
   call.
2. Otherwise → call Google Place Details, return its `lat / lng` to
   the caller. Do NOT write to `Property` here.

The Property row is only ever created or upgraded via
`POST /api/projects/{id}/properties` (eager find-or-create on
operator address confirmation). The details endpoint stays
read-only against `Property` — the cache fills as a byproduct of
operators confirming addresses, never as a write side-effect of
details fetches.

#### Lifecycle

- First pick of place X in project P: `/details` cache miss → Google
  call → form proceeds with the returned lat/lng. When the operator
  confirms, `/properties` creates the Property row with those
  coordinates.
- Subsequent picks of place X in project P (same submission or
  later, same operator or another): `/details` cache hit → no Google
  call. `/properties` returns the existing Property id.

#### Why no invalidation

Google's `placeId` is a stable identifier for a place. If an
operator manually pins an address and a matching autocomplete
result later surfaces, the `placeId`-backfill rule on
`resolveProperty` upgrades the existing Property row in place —
same `(projectId, placeId)` pair once the upgrade lands, no stale
cache entry to evict.

#### Why project-scoped

`Property` is project-scoped (see "Property" above). Two projects
covering the same neighborhood don't share Property rows, and they
don't share cache entries either. Cross-project caching is left
out alongside the v3 cross-project Property aggregate.

#### `projectId` is optional on the wire

Callers without a project context (none today, but the contract
shouldn't require one) can omit `projectId` and get proxy-only
behavior — straight pass-through to Google with no cache read.
Keeps the endpoint usable from places where project context isn't
available without a second "places" endpoint.

#### Concurrency

Two simultaneous cache misses for the same `(projectId, placeId)`
both hit Google and return the same coordinates. Only one
Property row is ever created — the `@@unique([projectId, placeId])`
constraint on `Property` makes the second write a no-op via
`resolveProperty`'s find-or-create path. Eventual consistency is
acceptable: both callers see identical lat/lng, and subsequent
picks hit cache.

#### Failure handling

A Google failure on cache miss surfaces as the same 502 the
endpoint returns today — the cache only holds successful
resolutions. A failed details call never pollutes `Property`
because `Property` is populated from the form-side `/properties`
path, not from `/details` response bodies.

#### Net savings

One Place Details call per repeat address pick within a project.
Autocomplete keystrokes still hit Google — per-session billed,
unavoidable for fresh searches.

## Child tables

One row per `SubmissionEntry`. Linked 1:1 by `id` (PK + FK,
cascade delete). Each child holds only its type's columns, with
`NOT NULL` wherever the type requires it.

Address-bearing children (laterals, branches, customer access,
address notes, the address-bound action types) hold a
`propertyId` FK NOT NULL instead of inline address columns. See
the Property section above.

### `MainlineInspection`

| Column           | Type      | Notes                                                  |
| ---------------- | --------- | ------------------------------------------------------ |
| `id`             | int PK FK |                                                        |
| `pipeSystem`     | enum      | `PipeSystem` — sewer / storm                           |
| `fromType`       | enum      | `AccessPointType` — upstream access point type         |
| `fromId`         | text      | upstream access point id                               |
| `toType`         | enum      | `AccessPointType` — downstream access point type       |
| `toId`           | text      | downstream access point id                             |
| `direction`      | enum      | `Direction` — upstream / downstream                    |
| `isContinuation` | bool      | default false                                          |
| `distance`       | float     | NOT NULL — measured run length                         |
| `resultCode`     | enum      | `ResultCode` — success / questionable / unsuccessful   |
| `depthFrom`      | int NULL  | inches, optional                                       |
| `depthTo`        | int NULL  | inches, optional                                       |
| `visualOnly`     | bool      | default false — surface-only mode (no crawler / push camera). See [visual-inspection-mode.md](visual-inspection-mode.md). |
| `qcStatus`        | enum NULL      | `QcStatus` — PM correctness override              |
| `qcNotes`         | text NULL      |                                                   |
| `videoReceivedBy` | int FK NULL    | Video receipt confirmation                        |
| `videoReceivedAt` | timestamp NULL |                                                   |
| `mapUpdatedBy`    | int FK NULL    | Map review confirmation                           |
| `mapUpdatedAt`    | timestamp NULL |                                                   |

### `LateralInspection`

`LateralInspection` and `BranchInspection` carry the same six PM
verification columns as `MainlineInspection` — they're shown once
on the mainline table above and elided here for brevity.

| Column           | Type      | Notes                                                                       |
| ---------------- | --------- | --------------------------------------------------------------------------- |
| `id`             | int PK FK |                                                                             |
| `propertyId`     | int FK    | NOT NULL — laterals are address-bound                                       |
| `building`       | text NULL | building this lateral serves; null = implicit default for single-structure  |
| `lateralId`      | text      | NOT NULL — `L1`, `L2`, etc.                                                 |
| `pipeSystem`     | enum      | `PipeSystem` — NOT NULL                                                     |
| `fromType`       | enum      | `AccessPointType` — NOT NULL                                                |
| `fromId`         | text      | NOT NULL                                                                    |
| `toType`         | enum      | `AccessPointType` — NOT NULL                                                |
| `toId`           | text      | NOT NULL                                                                    |
| `direction`      | enum      | `Direction` — NOT NULL                                                      |
| `isContinuation` | bool      | default false                                                               |
| `distance`       | float     | NOT NULL                                                                    |
| `resultCode`     | enum      | `ResultCode` — NOT NULL                                                     |
| `depthFrom`      | int NULL  | inches, optional                                                            |
| `depthTo`        | int NULL  | inches, optional                                                            |
| `visualOnly`     | bool      | default false — surface-only mode (no crawler / push camera). See [visual-inspection-mode.md](visual-inspection-mode.md). |
| `permissionRequired` | bool  | `@default(false)` — occupant permission was needed to access (e.g. roof-vent / interior entry). NOT NULL. |
| `qcStatus` / `qcNotes` / `videoReceived*` / `mapUpdated*` | (see MainlineInspection) | PM workflow |

### `BranchInspection`

Adds `branchId` on top of the lateral shape. `building` here is the
**destination** building (the one this branch serves), independent
of the parent inspection's building. The parent inspection can be a
`LateralInspection` (direct branch) or another `BranchInspection`
(sub-branch) — distinguished by walking the declaring tap's
`entryId`; see
[`../pipe-tree/addresses-laterals-branches.md`](../pipe-tree/addresses-laterals-branches.md)
"Tap → inspection chain."

| Column                  | Type      | Notes                       |
| ----------------------- | --------- | --------------------------- |
| (lateral columns above) |           |                             |
| `branchId`              | text      | NOT NULL — `B1`, `B2`, etc. |

### `CustomerAccess`

| Column            | Type           | Notes                                       |
| ----------------- | -------------- | ------------------------------------------- |
| `id`              | int PK FK      |                                             |
| `propertyId`      | int FK         | NOT NULL — CA is always at a property       |
| `attemptedAt`     | timestamptz    | NOT NULL — instant access was attempted (`@db.Timestamptz`). Replaced the old bare `attemptTime` (`@db.Time(0)`): the operator enters a wall-clock time-of-day, but the **server** combines it with the submission's work-day in the operating zone into this instant on save — only the server authoritatively knows `APP_TIMEZONE`, so the client sends civil time and never resolves the zone |
| `outcome`         | enum           | NOT NULL — `AccessOutcome` enum value       |
| `scheduledReturn` | timestamptz NULL | only when `outcome = AccessOutcome.scheduled`; `@db.Timestamptz` |
| `contactName`     | text NULL      |                                             |
| `contactPhone`    | text NULL      |                                             |

### Common locator shapes

Two repeating shapes show up across the action children. Listed once
here, referenced by name below.

**Mainline locator** (`pipeSystem` + segment endpoints; no
address/lat/lng — mainline is identified entirely by its access
points):

| Column         | Type   | Notes                        |
| -------------- | ------ | ---------------------------- |
| `pipeSystem`   | enum   | `PipeSystem` — NOT NULL      |
| `fromType`     | enum   | `AccessPointType` — NOT NULL |
| `fromId`       | text   | NOT NULL                     |
| `toType`       | enum   | `AccessPointType` — NOT NULL |
| `toId`         | text   | NOT NULL                     |

**Lateral locator** (property reference + lateralId):

| Column       | Type   | Notes                                |
| ------------ | ------ | ------------------------------------ |
| `propertyId` | int FK | NOT NULL                             |
| `lateralId`  | text   | NOT NULL — `L1`, `L2`, etc.          |

**Branch locator** (lateral locator + branchId):

| Column       | Type   | Notes                                             |
| ------------ | ------ | ------------------------------------------------- |
| `propertyId` | int FK | NOT NULL                                          |
| `lateralId`  | text   | NOT NULL — chain-root lateral (constant across chain) |
| `branchId`   | text   | NOT NULL — `B1`, `B2`, etc.                       |

### Mainline / lateral / branch action children

The 12 action child tables (`MainlineJettingRequest`, `LateralJettingRequest`, `BranchJettingRequest`, `MainlineJetting`, `LateralJetting`, `BranchJetting`, `LateralCleaning`, `BranchCleaning`, `LateralCleanoutRequest`, `BranchCleanoutRequest`, `LateralCleanoutInstall`, `BranchCleanoutInstall`) each carry the appropriate `{mainline, lateral, branch}` locator above plus the action-specific columns listed in the per-type tables in [`entry-form.md`](entry-form.md). Cleanouts are property-side, so no mainline variant. Cleaning is never performed on mainline (the jetter is the mainline tool).

### `TrafficControlRequest`

Mainline-only — TC is needed to work in/around a specific mainline
access point (manhole in the road, catch basin, etc.). Single
access point, not a segment, so it doesn't reuse the mainline
locator (which has from + to).

| Column         | Type      | Notes                                 |
| -------------- | --------- | ------------------------------------- |
| `id`           | int PK FK |                                       |
| `pipeSystem`   | enum      | `PipeSystem` — NOT NULL               |
| `accessType`   | enum      | `AccessPointType` — NOT NULL          |
| `accessId`     | text      | NOT NULL — id of the access point     |
| `reason`       | text      | NOT NULL                              |

### `RepairRequest`

Equipment-scoped, not pipe-scoped — operator flags damaged or
broken gear (jetter, camera, hose, truck, etc.) for shop fix.
Carries no locator: the submission's project + truck context is
enough; the failure isn't bound to a pipe segment or property.

| Column              | Type      | Notes                                  |
| ------------------- | --------- | -------------------------------------- |
| `id`                | int PK FK |                                        |
| `equipmentAffected` | text      | NOT NULL — what broke                  |
| `description`       | text      | NOT NULL — what's wrong with it        |

### `Note`

Project-wide free-form note. No locator at all — just text.

| Column | Type      | Notes    |
| ------ | --------- | -------- |
| `id`   | int PK FK |          |
| `text` | text      | NOT NULL |

### `AddressNote`

Address-bound note. Used when the operator wants to record context
about a specific property (e.g. "dog in yard, knock first",
"existing cleanout spotted on south side") without performing any
other entry type at that address.

**No pipe-level scoping by design.** AddressNote has no `lateralId`
or `branchId` and there is no `LateralNote` / `BranchNote` type.
The use case that drove this entry type was the pre-work survey
visit — operators walking a project before any inspection
equipment is on site, noting things like "spotted an existing
cleanout here." Knowing which specific lateral or branch a note
applies to requires actual inspection equipment to determine; if
the operator has that, they should be running an inspection and
attaching the commentary to that inspection's `notes` field
(which lives on base `SubmissionEntry`). Pipe-level notes belong
to pipe-level entries, not to standalone notes.

| Column       | Type      | Notes    |
| ------------ | --------- | -------- |
| `id`         | int PK FK |          |
| `propertyId` | int FK    | NOT NULL |
| `text`       | text      | NOT NULL |

## Query layer impact

`pipe-tree/` queries hit the typed children directly — no
discriminator filter on the base. `MainlineInspection`,
`LateralInspection`, `BranchInspection` are the source of truth
for inspection queries. The shared `entry` relation pulls the
base row and onward to `submission`.

Election scope is computed from child columns: segment endpoints,
`pipeSystem`, `isContinuation`, plus `propertyId` / `building` /
`lateralId` / `branchId` for laterals and branches. Newest
`createdAt` in scope wins, same primitive as before.

## I/O shape — typed per-type, no union

Each typed entry has its own `Input` interface (for create) and
`Patch` type (for update) exported from its own file in
[`src/lib/submissions/entries/`](../../src/lib/submissions/entries).
Twenty types → twenty files, one per type. No `EntryCreateInput`
discriminated union, no `EntryPatchInput` union — unions invite
generic dispatchers and give consumers a reason to import "all
types at once." Each route / form / consumer imports ONLY the
specific type it handles.

The same typed shape is the wire format on `POST` and `PATCH`, the
shape stored in `DraftEntry.data` jsonb, and the shape the editor's
form state holds. No flat "one big object with nullable keys"
intermediate.

Per-type create input example:

```ts
// src/lib/submissions/entries/lateral-inspection.ts
export interface LateralInspectionInput {
  propertyId: number;          // pre-resolved by AddressInput
  building: string | null;
  lateralId: string;
  pipeSystem: PipeSystem;
  fromType: AccessPointType;
  fromId: string;
  // ... other lateral-inspection fields
  branches: BranchTapInput[];  // each branch carries its own propertyId
}

export type LateralInspectionPatch = Partial<Omit<LateralInspectionInput, "branches">> & {
  branches?: BranchTapInput[];
};
```

Address-bearing types take `propertyId: number` directly. Inspection
types nest their tap sub-arrays (`taps[]` on mainline, `branches[]`
on lateral); each tap carries its own `propertyId`. No top-level
`address` / `taps` siblings at the wire boundary — they're fields
of the typed shape, not outside it.

The POST body for `POST /api/submissions/{id}/lateral-inspections`
is `{ sortOrder, notes, lateralInspection: LateralInspectionInput, fromDraftId? }`.
The PATCH body for the matching PATCH route is
`{ base?: BasePatchFields, lateralInspection?: LateralInspectionPatch }`.
`entryType` never appears in the wire body — the URL path is the
discriminator.

## API surface

60 typed endpoints: 20 POST + 20 PATCH + 20 DELETE. No generic
`POST /entries` or `DELETE /entries/:id`. The URL path is always
the type discriminator; the body is the typed variant for that
path. DELETE handlers filter by both id AND `entryType` — a
mis-routed delete 404s instead of silently succeeding.

Full endpoint list + Zod schema layout lives in
[`entry-api-surface.md`](entry-api-surface.md).

Draft finalize: the editor POSTs to the matching typed endpoint with
an optional `fromDraftId` — the server deletes the draft inside the
create transaction. No per-type finalize endpoint; no server-side
"which type is this draft" dispatcher.

## Writes — explicit per-type functions

One file per type under
[`src/lib/submissions/entries/`](../../src/lib/submissions/entries).
Each file exports `createX(tx, args)` and `updateX(tx, args)` for
its type, alongside its `Input` / `Patch` shapes + read include +
`Read` type. `shared.ts` holds the small set of genuinely shared
primitives (`AddressInput`, `BaseCreateFields`, `BasePatchFields`,
`baseEntryInclude`, `resolveProperty`). Per-type modules import
the base primitives but **not** `resolveProperty` — the form
resolves Property eagerly via `/api/projects/{id}/properties` and
per-type writes take `propertyId` directly.

- **No union intake.** Each function signature is specific to its
  child. `createLateralInspection` takes
  `BaseCreateFields & { input: LateralInspectionInput }` — nothing
  else fits.
- **No `createEntry(union)` dispatcher.** The only switch in the
  system is the client editor's save handler picking which typed
  POST endpoint to call — explicit at the call site, not hidden
  in a helper.
- **No `createBase(tx, ...)` helper.** Each create function
  inlines its own `tx.submissionEntry.create(...)`; it's one
  line, extracting it was hollowing.
- **No `insertMainlineTaps(...)` / `insertBranchTaps(...)`
  helpers.** Each inspection create iterates its own taps inline.
- **`resolveProperty(tx, projectId, address)` lives in `shared.ts`**
  — find-or-create with placeId-first priority. Production caller
  is the `POST /api/projects/{id}/properties` endpoint that the
  form-side `AddressInput` POSTs to on selection. Test factories +
  seed scripts also call it directly. Per-type write modules don't
  call it; they take `propertyId: number` already-resolved.
- **`BaseCreateFields` and `BasePatchFields` in `shared.ts` are
  legitimate shared types** — they match the columns on the
  `SubmissionEntry` base row (`submissionId`, `projectId`,
  `sortOrder`, `notes`, `createdAt?` on create; `notes` on
  patch). Every typed create/update takes these identically
  because there IS one base row for every type. Shape identity
  over a single DB row, not a union over types. See "CTI
  discipline" for the distinction.
- **`BasePatchFields` is deliberately narrow.** PM-workflow
  columns (`qcStatus`, `qcNotes`, `videoReceived*`,
  `mapUpdated*`) live on the inspection typed children and are
  set by dedicated PM endpoints (`/accept`, `/verify`, `/qc`),
  not via the entry PATCH. They aren't on base; keeping
  `BasePatchFields` narrow prevents a PATCH caller from mutating
  those columns as a side effect of an edit.

Update functions follow the same shape. An address change patches
`propertyId` directly (the form resolved the Property up front via
`/api/projects/{id}/properties`); the PATCH path does no
`resolveProperty`, and re-pointing never deletes the old Property
row. Tap arrays (mainline taps, branch taps on laterals) use
replace-all semantics — the editor sends the full list, the server
wipes and re-inserts.

## Reads — parallel typed queries, no all-children include

No `entryWithRelationsInclude` with 20 LEFT JOINs returning 19 null
children per row. That was bloat masquerading as "simplicity."

Two read patterns:

1. **Single-type reads** (pipe-tree, dashboards, reports, POST
   re-fetch). Query the typed child directly with `entry` included,
   using the per-type `readInclude` exported by each file:

   ```ts
   import { mainlineInspectionReadInclude } from "@/lib/submissions/entries/mainline-inspection";

   prisma.mainlineInspection.findMany({
     where: { entry: { projectId } },
     include: mainlineInspectionReadInclude,
   });
   ```

   No 20-way JOIN. Only rows of that type come back. Each include
   shape + `<Type>Read` type alias is defined in its own per-type
   file under
   [`src/lib/submissions/entries/`](../../src/lib/submissions/entries).

2. **Mixed-type reads** (submission editor, audit log). Call
   `loadSubmissionEntries(submissionId)` from
   [`src/lib/submissions/entries/load.ts`](../../src/lib/submissions/entries/load.ts)
   — 20 parallel typed `findMany` calls, merged server-side into
   a single list sorted by `entry.sortOrder` with an explicit
   `kind` discriminator. Client narrows on `kind` to render
   per-type UI. `load.ts` is the only file that imports from
   every sibling per-type module — per-type modules never import
   from `load.ts`, keeping the module graph acyclic.

## Tap — project-scoped infrastructure, FK-linked to Property

Tap holds a `propertyId` FK to the same Property row the typed
children at that address reference — one source of truth for the
address.

| Column              | Type      | Notes                                                                                                                                                     |
| ------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                | int PK    |                                                                                                                                                           |
| `entryId`           | int FK    | Inspection that discovered this tap; cascade delete                                                                                                       |
| `submissionId`      | int FK    | Denormalized for project-wide tap queries                                                                                                                 |
| `projectId`         | int FK    | Denormalized (same)                                                                                                                                       |
| `propertyId`        | int FK    | **Same Property row the typed children at that address reference.** Cross-address branches = propertyId mismatch with parent inspection's propertyId.    |
| `building`          | text NULL | Destination building the tap anchors at — null on single-structure lots, name on multi-structure. Independent of any parent inspection's building value.  |
| `lateralId`         | text      | default `"L1"`                                                                                                                                            |
| `branchId`          | text NULL | null for mainline taps; set for branch taps                                                                                                               |
| `location`          | float     | Footage along the parent pipe run                                                                                                                         |
| `obligationLevel`   | enum NULL | `TapObligationLevel` — mainline-tap obligation: `full` / `pl` / `nr`. Set when `branchId IS NULL`, null otherwise.                                       |
| `branchObligationLevel` | enum NULL | `BranchTapObligationLevel` — branch-tap obligation: `requested` (default) / `not_requested`. Set when `branchId IS NOT NULL`, null otherwise. Separate enum from `obligationLevel` so mainline + branch obligations don't collide. |

Tap is a feature of the inspection that discovered it AND a
first-class project-address infrastructure entity. Both roles are
preserved: `entryId` FK gives the discovery context, `projectId` + `propertyId`
index enables "all taps at this address" queries without joining
through the inspection.

Cross-address branch example: lateral L1 at 3266 Tiger
(`inspection.propertyId = 12`) has a branch tap serving 3253 Tiger
(`tap.propertyId = 15`). The FK mismatch IS the cross-address
signal — no address-string comparison needed.

## CTI discipline — what NOT to build

Patterns that look helpful but reintroduce the wide-table mental
model:

- **No flatteners / normalizers.** Adapter layers that map typed
  children back into a flat wide-table shape so downstream code
  doesn't have to change. The downstream code must change.
  ("`flatten-entry.ts`" / "`project-actions.ts` Normalized type.")
- **No conceptual adapters.** Helper functions that wrap the old
  mental model in new clothes: `isInspection(entryType)`,
  `inspectionTypeFor(pipe)`. The consumer keeps thinking in
  "inspection + pipe-type discriminator" while technically using the
  new enum values. Direct
  `entry.entryType === EntryType.mainline_inspection` comparisons
  narrow the typed child; the helper doesn't.
- **No generic "union accessor" helpers.** A single function that
  walks all 20 typed children to return a unified value
  (`entryLocatorLabel(entry)`). Each consumer narrows on
  `entryType` and reads the specific typed field it needs.
- **No single generic `POST /entries`.** 20 typed endpoints. URL is
  the discriminator.
- **No 20-way LEFT JOIN include.** Parallel typed queries for
  mixed-type reads (see "Reads" above).
- **No hollowed endpoints for the sake of extraction.** Helpers
  exist only for genuinely reusable logic with real content
  (`resolveProperty`). `createBase(...)` hiding a one-line Prisma
  call is not a helper; it's a hollow wrapper.
- **Per-enum metadata is fine, behavioral helpers branching on it
  are not.** `EntryTypeMeta[t].category === "inspection"` used in
  a Prisma `{ in: entryTypesByCategory("inspection") }` filter or a
  guard at a write boundary is a query scope. Wrapping it in
  `isInspection(entry)` and dispatching different code paths inside
  the consumer is the old single-entry-table pattern in disguise.
- **Shared row-shape types are fine, shared unions over types
  are not.** `BaseCreateFields` / `BasePatchFields` in
  `entries/shared.ts` describe columns on the ONE shared base
  table — naming them once beats inlining the field list in 20
  typed function signatures, and they can't enable dispatching
  because nothing consumes them standalone. An `EntryCreateInput =
  A | B | C | ...` union, on the other hand, is a union OVER the
  20 types — it invites "give me any entry" consumers and
  dispatchers. The difference is whether the shared type describes
  a single concrete shape (row columns) or a range of distinct
  shapes (discriminated variants).

## Write paths

Three write paths, all typed:

1. **`POST /api/submissions/{id}/<type>`** — body is
   `{ sortOrder, notes, <typedChild>: <Type>Input, fromDraftId? }`.
   Creates base + typed child + taps (if inspection) in one
   transaction via the matching `createX(tx, args)` function.
2. **`POST /api/submissions/{id}/<type>` with `fromDraftId` in body**
   — same as (1), additionally deletes the matching `DraftEntry`
   inside the transaction. This is how drafts finalize.
3. **`PATCH /api/submissions/{id}/<type>/{entryId}`** — body is
   `{ base?, <typedChild>?: <Type>Patch }`. Updates base + typed
   child; address changes re-resolve Property. Multi-device
   optimistic locking operates on nested paths (`base.notes`,
   `lateralInspection.lateralId`, `lateralInspection.address`).

## Drafts

`DraftEntry.data` stays a JSON blob — no schema. The finalize path
reads the blob, validates the type's required fields, then creates
base + child. Drafts don't need to change shape; they're already
pre-validation by design.

## Indexes & performance

The schema indexes for the workload it actually has. Three pieces.

### Project denormalization on base

`SubmissionEntry.projectId` is denormalized from the parent
submission. It's set on insert from the parent's `projectId` and
only changes if the submission itself moves projects (rare). Every
project-scoped query — and basically every query in `pipe-tree/`,
`project-actions.ts`, and `project-pace.ts` is project-scoped —
joins through this column instead of walking
`entry → submission → project`.

### FK indexes everywhere

Prisma doesn't auto-create indexes on FK columns. Every FK column
on every entry table — base, typed children, audit, file relations —
carries an explicit `@@index`. Child PKs are covered for free
because the child's PK IS the FK to base. Closed dev-controlled
sets are Postgres enums, not FK pointers, so they don't participate
here.

### Hot-path composite indexes

Two indexes carry most of the load:

| Index | Covers |
| ----- | ------ |
| `SubmissionEntry(projectId, entryType, createdAt desc)` | Every pipe-tree fetch ("all inspections of type T for project P, newest first"). The `createdAt desc` part lets election's "newest wins" be the natural read order. |
| `SubmissionEntry(submissionId, sortOrder)` | The submission-editor list view fetches in this order on every render. |

A per-child composite on segment-scope columns was considered and
dropped — `markElected` groups in app code, not SQL, so the DB
doesn't benefit from a multi-column scope index. If a future
SQL-level grouping query emerges, revisit per-child.

### Drafts: `jsonb`

`DraftEntry.data` is `jsonb`. Same parse cost as text-stored JSON,
but enables `data->>'field'` querying, optional GIN indexing, and
Prisma's typed `Json` field. Costs nothing if no one queries inside
it.

### Index work out of scope

- **CHECK constraints** for cross-field rules (e.g.
  `scheduledReturn` only when `outcome = AccessOutcome.scheduled`).
  Postgres can express these as enum-comparison CHECKs, but the
  rule lives in the per-type Zod schema and the audit log already
  records the value — net win is small for an internal-tool
  workload; trust the app.
- **Materialized view for completion state.** Worth revisiting
  when the PM review action layer is finalized — it's the natural
  trigger for a refresh, and address-tab read latency is the
  natural metric to watch.
- **`Event` partitioning.** Skip until table size warrants it.
- **Soft-delete cursor for delta polling.** `Attachment.deletedAt`
  and `DraftEntry.removedAt` are server-authoritative delete cursors
  for the delta-poll transport
  (`docs/architecture/submission-editor-state.md` § "Transport").
  `SubmissionEntry` is hard-delete post-audit-overhaul; the delta
  endpoint queries `Event` for `submission_entry_deleted` rows with
  `recordedAt > since` instead. The audit log (`Event`) survives
  the entry's deletion because `Event.targetId` is a plain integer
  with no FK — the row stays even after the entry is gone, and
  the deletion event's `payload.before` snapshot is the only
  surviving record of what existed.

## Out of scope

- `Attachment` — FKs to `SubmissionEntry.id`. Cascade delete on the
  base removes them. See [`../platform/attachments.md`](../platform/attachments.md).
- `Event` — every state change writes one row via `recordEvent()`
  with `targetType = submission_entry`, `targetId = <entry id>`,
  and a payload that snapshots the typed-child read shape. See
  `docs/platform/audit.md` for the full contract.
- Per-entry attachment requirements — `EntryAttachmentRequirements`
  (in [`../../src/lib/enum-metadata.ts`](../../src/lib/enum-metadata.ts))
  is keyed by `EntryType` only (the entry type IS the pipe type, no
  separate pipe-type column).

## PM verification columns

Three groups of PM-workflow columns live on each inspection typed
child (`MainlineInspection`, `LateralInspection`,
`BranchInspection`):

| Column pair                             | Set by                       | Event action                        |
| --------------------------------------- | ---------------------------- | ----------------------------------- |
| `qcStatus` / `qcNotes`                  | `PATCH /api/entries/{id}/qc` and `PATCH /api/entries/{id}/accept` | `submission_entry_accepted` / `submission_entry_rejected` for status transitions; `submission_entry_updated` for notes-only edits |
| `videoReceivedBy` / `videoReceivedAt`   | `PATCH /api/entries/{id}/verify` (`step: "videoReceived"`) | `submission_entry_video_received` |
| `mapUpdatedBy` / `mapUpdatedAt`         | `PATCH /api/entries/{id}/verify` (`step: "mapUpdated"`)    | `submission_entry_map_updated`    |

Routes look up `entryType` on the base row, then dispatch the
typed Prisma call to the matching child. Action entries don't
match any of the three inspection types and reject the request.

`qcReviewedBy` / `qcReviewedAt` are intentionally not stored — the
`Event` row's `actorUserId` + `recordedAt` are the canonical history.
