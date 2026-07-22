---
implementedBy:
  - src/app/(dashboard)/submissions/[id]/entries/
stability: current
---

# Entry Form

Per-type field visibility, defaults, and data-flow contract for the
submission editor's entry form. The form is the operator's primary
input surface — every inspection, action request, and note enters
the system through it.

Each entry type is a distinct typed form. There is no single "entry
form component" that branches on `entryType` + a pipe discriminator;
there are 20 typed form variants, each bound to its own typed child
`Input` exported from
[`src/lib/submissions/entries/<type>.ts`](../../src/lib/submissions/entries).

Companion to:

- [`entry-storage.md`](entry-storage.md) — DB schema, I/O shape,
  CTI discipline.
- [`entry-api-surface.md`](entry-api-surface.md) — per-type POST /
  PATCH / DELETE endpoints.
- [`entry-api-surface.md`](entry-api-surface.md) "Submit
  validation gates" — gates the submit route enforces.
- [`entry-picker.md`](entry-picker.md) — kind-selection surface
  that routes into these forms.
- [`photo-capture.md`](photo-capture.md) — photo slots + upload.
- [`carryforward.md`](carryforward.md) — what data carries between
  entries.

## Form state contract

Each form variant holds typed state matching its entry type's
shape. There is **no flat `Record<string, unknown>`** form state.
No `entry.fromId` access that might be null because the entry is
actually a cleanout install; the cleanout install form's state
doesn't have a `fromId` field at all.

For a lateral inspection form, the wire payload is:

```ts
{
  sortOrder: number | null;   // filled by server on create
  notes: string | null;
  lateralInspection: {
    propertyId: number;       // pre-resolved by AddressInput
    building: string | null;
    lateralId: string;
    pipeSystem: PipeSystem;
    fromType: AccessPointType;
    fromId: string;
    toType: AccessPointType;
    toId: string;
    direction: Direction;
    isContinuation: boolean;
    distance: number;
    resultCode: ResultCode;
    depthFrom: number | null;
    depthTo: number | null;
    branches: BranchTapInput[];   // each branch carries its own propertyId
  };
}
```

Branches live under `lateralInspection.branches`. No top-level
`houseNumber` / `streetName` / `building` / `taps`. The form inputs
bind directly to these nested paths.

**Address resolution is eager.** The `AddressInput` component
POSTs to `/api/projects/{id}/properties` the moment the operator
confirms an address (Places autocomplete pick or manual pin save)
and stores the returned propertyId in form state. Submit blocks
on `propertyId == null` via `requirePropertyId(addr)` in the
serializer — the form has the resolved id before sending the entry,
so the wire payload carries `propertyId` directly and the server-
side per-type writes never need to call `resolveProperty()`.

Form state still keeps the address display fields (`houseNumber`,
`streetName`, `placeId`, `latitude`, `longitude`) alongside
`propertyId` for re-rendering the picker; only `propertyId` survives
to the wire.

On save, the form POSTs to `/api/submissions/{id}/lateral-inspections`
with the body `{ sortOrder, notes, lateralInspection, fromDraftId? }`.
The same shape saves to `DraftEntry.data` during auto-save.

## Entry types

20 typed entries. Entry type IS the pipe type — no separate pipe
discriminator on any entry row. Grouping here is for UI
categorization (kind picker) only; each type has its own form.

| Kind        | Typed entries                                                            |
| ----------- | ------------------------------------------------------------------------ |
| Inspection  | mainline, lateral, branch                                                |
| Request     | customer_access, mainline_jetting_req, lateral_jetting_req, branch_jetting_req, lateral_cleanout_req, branch_cleanout_req, traffic_control, repair |
| Resolution  | mainline_jetting, lateral_jetting, branch_jetting, lateral_cleaning, branch_cleaning, lateral_cleanout_install, branch_cleanout_install |
| Note        | note, address_note                                                       |

Full enum value list in
[`src/lib/enum-metadata.ts`](../../src/lib/enum-metadata.ts) (the
`EntryType` re-export + `EntryTypeLabel` map).

## Per-type field visibility

Every field below is `NOT NULL` at the DB level unless marked
Optional, so the form's typed state holds the same. No
`string | null` softening "just in case." See
[`feedback_schema_is_contract` rule](entry-storage.md#cti-discipline-—-what-not-to-build).

### Mainline inspection (`POST /mainline-inspections`)

Typed child: `mainlineInspection` with `taps: MainlineTapInput[]`.
No address — mainline is identified by access points.

| Field              | Required | Default  |
| ------------------ | -------- | -------- |
| `visualOnly`       | Yes      | false (Camera) |
| `pipeSystem`       | Yes      | Sewer    |
| `fromType` + `fromId` | Yes | —        |
| `toType` + `toId`| Yes      | —        |
| `direction`        | Yes      | Upstream |
| `isContinuation`   | No       | false    |
| `distance`         | Yes      | —        |
| `resultCode`       | Yes      | —        |
| base `notes`       | Conditional (result = questionable / unsuccessful) | — |
| `depthFrom` / `depthTo` | Optional | — |
| `taps[]`           | Optional | []       |

`visualOnly` is the mode pill at the form header — see [`visual-inspection-mode.md`](visual-inspection-mode.md). Camera (default) means a crawler or push camera was run; Visual means a surface-only assessment with distance still measured (walk wheel).

### Lateral inspection (`POST /lateral-inspections`)

Typed child: `lateralInspection` with `address` + `branches[]`.

| Field            | Required | Default  |
| ---------------- | -------- | -------- |
| `visualOnly`     | Yes      | false (Camera) |
| `permissionRequired` | Yes  | false (open access) |
| `address`        | Yes      | —        |
| `building`       | Optional | null     |
| `lateralId`      | Yes      | `"L1"`   |
| `pipeSystem`     | Yes      | Sewer (pinned — laterals are sewer-only) |
| `fromType` + `fromId` | Yes | —      |
| `toType` + `toId` | Yes   | —        |
| `direction`      | Yes      | Upstream |
| `isContinuation` | No       | false    |
| `distance`       | Yes      | —        |
| `resultCode`     | Yes      | —        |
| base `notes`     | Conditional | —     |
| `depthFrom` / `depthTo` | Optional | — |
| `branches[]`     | Optional | []       |

`building` is the per-inspection qualifier — null = implicit
default building for single-structure lots; named for
multi-structure lots (see
[`addresses-laterals-branches.md`](../pipe-tree/addresses-laterals-branches.md)
Rule 5). Empty strings are coerced to null at the write boundary.

`permissionRequired` is the violet toggle below the address. Open
access is the implied baseline (default false); the operator flags only
the exception — a locked gate, fenced yard, or backyard that required
gaining permission to reach the access point. It is **not** on mainline
(no property access in the public right-of-way). Roof inspections are a
separate, conclusive signal: they are recorded via the `RV` (roof vent)
access-point type on `fromType`/`toType` — the unambiguous push-camera
entry point on the roof — not by a flag. `RV` implies permission and is
counted as such at query time. (There is no enforcement yet that `RV`
appears only as a starting endpoint; see the access-point start/stop
validity work.)

### Branch inspection (`POST /branch-inspections`)

Typed child: `branchInspection`. Lateral fields (including
`visualOnly`, `permissionRequired`, `building` — destination building,
independent of any parent lateral's building) plus:

| Field        | Required | Default |
| ------------ | -------- | ------- |
| `branchId`   | Yes      | `"B1"`  |
| `branches[]` | Optional | `[]`    |

A branch can subdivide into further branches in real-world plumbing
(a side run off the cafeteria's grease line, a sub-tee feeding an
ADU, etc.). Each entry in `branches[]` is a `BranchTapInput` — the
same shape lateral inspection uses — and the query layer already
treats taps owned by a branch inspection identically to taps owned
by a lateral inspection (see
[`addresses-laterals-branches.md`](../pipe-tree/addresses-laterals-branches.md)
"Branch tap" and
[`access-point-scoping.md`](access-point-scoping.md)). The new tap
becomes a child branch with `tap.branchId` numbered against the
destination Property's existing flat-`B*` namespace, just like a
branch tap discovered during a lateral inspection.

### Customer access (`POST /customer-accesses`)

Every C/A entry counts as a failed access attempt toward the
escalation counter regardless of outcome.

Typed child: `customerAccess`.

| Field             | Required                                       | Default                   |
| ----------------- | ---------------------------------------------- | ------------------------- |
| `address`         | Yes                                            | —                         |
| `attemptTime`     | Yes                                            | Current time HH:MM        |
| `outcome`         | Yes (`AccessOutcome` enum)                     | `AccessOutcome.no_answer` |
| `scheduledReturn` | If `outcome === AccessOutcome.scheduled`       | null                      |
| `contactName`     | Optional (even when SCHEDULED)                 | null                      |
| `contactPhone`    | Optional (even when SCHEDULED)                 | null                      |

Free-form text about the attempt (what was said, what the door looked
like, why access wasn't possible) goes in the shared
`SubmissionEntry.notes` field. CustomerAccess does **not** carry a
separate `reason` column — unlike the six request-type children
(jetting / cleanout / traffic-control requests), where `reason`
carries a distinct request-justification semantic, the customer-access
attempt context is naturally a `notes` value.

Outcomes: `AccessOutcome.no_answer`, `AccessOutcome.tag_left`,
`AccessOutcome.scheduled`, `AccessOutcome.denied`. There is no
`completed` outcome by design — every C/A entry is "access was not
possible outside of ___"; successful access produces other entry
types (inspections, cleanout requests, etc.), not a C/A. `tag_left`
records that a physical door tag was left behind for the resident —
distinct from a bare `no_answer` where nothing was left. `scheduled`
surfaces an appointment tag on the addresses tab with the scheduled
date.

### Mainline jetting request (`POST /mainline-jetting-requests`)

Typed child: `mainlineJettingRequest`. No address. No reusable
"jetting_request" form — mainline / lateral / branch jetting
requests are three distinct form variants because the locator
differs.

| Field                   | Required | Default |
| ----------------------- | -------- | ------- |
| `pipeSystem`            | Yes      | Sewer   |
| `fromType` + `fromId` | Yes      | —       |
| `toType` + `toId`     | Yes      | —       |
| `reason`                | Yes      | —       |

### Lateral jetting request (`POST /lateral-jetting-requests`)

Typed child: `lateralJettingRequest`. Specifies the point-to-point run
it covers, like the lateral inspection. The `from`/`to` pair starts
**blank** — the operator picks the run explicitly; there's no pre-filled
whole-line default (a pre-filled pair is wrong-once: it looks valid and
gets submitted unchanged when a specific segment was meant). The create
schema enforces the pair via `refineAccessPointPair`. `pipeSystem` is
fixed to sewer and not asked in the form (laterals are sewer-only today),
mirroring the inspection.

| Field                 | Required   | Default     |
| --------------------- | ---------- | ----------- |
| `address`             | Yes        | —           |
| `lateralId`           | Yes        | `"L1"`      |
| `pipeSystem`          | Yes        | `Sewer` (pinned — laterals are sewer-only) |
| `fromType` + `fromId` | Yes        | —           |
| `toType` + `toId`     | Yes        | —           |
| `reason`              | Yes        | —           |
| `dewatering`          | No         | `false`     |
| `plugRequired`        | No         | `false`     |

`pipeSystem` is **required on the wire** — the create schema enforces it
even though the form fixes it to sewer and shows no picker, so non-UI
clients must send it. The optional `dewatering` and `plugRequired` flags
(both default `false`) apply to every jetting request and jetting
resolution variant — they're omitted from the other tables here for
brevity.

### Branch jetting request (`POST /branch-jetting-requests`)

Typed child: `branchJettingRequest`. Lateral fields plus `branchId`, and
the same point-to-point pair, which also starts **blank** — the operator
picks it explicitly (no pre-filled default). The create schema enforces
it. (Existing rows predating these fields were one-time backfilled to the
whole-branch run B→F at the DB level — that's the data backfill, not a
form default.)

| Field                 | Required | Default     |
| --------------------- | -------- | ----------- |
| `address`             | Yes      | —           |
| `lateralId`           | Yes      | `"L1"`      |
| `branchId`            | Yes      | `"B1"`      |
| `pipeSystem`          | Yes      | `Sewer` (pinned — laterals are sewer-only) |
| `fromType` + `fromId` | Yes      | —           |
| `toType` + `toId`     | Yes      | —           |
| `reason`              | Yes      | —           |

`pipeSystem` is required on the wire here too (form-fixed to sewer, no
picker).

### Mainline jetting resolution (`POST /mainline-jettings`)

Typed child: `mainlineJetting`. No address.

| Field                 | Required | Default |
| --------------------- | -------- | ------- |
| `pipeSystem`          | Yes      | Sewer   |
| `fromType` + `fromId` | Yes      | —       |
| `toType` + `toId`     | Yes      | —       |
| `passes`              | Yes      | —       |
| `resultCode`          | Yes      | Clean   |
| `plugUsed`            | No       | `false` |
| `pressurePsi`         | No       | —       |
| `flowGpm`             | No       | —       |
| `nozzleHead`          | No       | —       |

**`resultCode` describes the operator's read on the WORK ATTEMPT, not
the pipe's efficacy** — did they reach the intended point / feel they
got it. Surface labels are **Clean / Maybe / Needs more** (the
`ActionResultLabel` map over the shared `ResultCode` enum); whether the
pipe is actually clear is the follow-up inspection's call. See
[`result-code-semantics.md`](../pipe-tree/result-code-semantics.md).

`pressurePsi` / `flowGpm` are non-negative integers; `nozzleHead` is the
`NozzleHead` enum (flusher / penetrator / chisel / rotary / root_cutter /
bottom_cleaner) — all three optional (the operator records what they
know). The before-condition photo is **optional** (was required) — you
can't always capture a clean "before" mid-run.

### Lateral / Branch jetting resolution

Same as mainline jetting minus `pipeSystem` / `from*` / `to*`, plus
`address`, `lateralId` (and `branchId` for branch). Same optional
`pressurePsi` / `flowGpm` / `nozzleHead` and the same reframed
`resultCode`. Three distinct forms.

### Lateral / Branch cleaning (`POST /lateral-cleanings`, `POST /branch-cleanings`)

Typed child: `lateralCleaning` / `branchCleaning`. Cleaning is
never performed on mainline.

| Field              | Required | Default |
| ------------------ | -------- | ------- |
| `address`          | Yes      | —       |
| `lateralId` (+ `branchId` for branch) | Yes | `L1` / `B1` |
| `cleaningMethod`   | Yes      | Bladder |
| `resultCode`       | Yes      | Success |

### Lateral / Branch cleanout request

Typed child: `lateralCleanoutRequest` / `branchCleanoutRequest`.
Cleanouts are property-side access points; no mainline variant.

| Field            | Required | Default |
| ---------------- | -------- | ------- |
| `address`        | Yes      | —       |
| `lateralId` (+ `branchId` for branch) | Yes | — |
| `lateralDepth`   | Yes (inches) | — |
| `surfaceType`    | Yes      | Dirt    |
| `reason`         | Yes      | —       |

### Lateral / Branch cleanout install

Typed child: `lateralCleanoutInstall` / `branchCleanoutInstall`.

| Field             | Required | Default |
| ----------------- | -------- | ------- |
| `address`         | Yes      | —       |
| `lateralId` (+ `branchId` for branch) | Yes | — |
| `installLocation` | Yes      | —       |
| `depth`           | Optional (inches) | — |
| `materials`       | Yes      | —       |

### Traffic control request (`POST /traffic-control-requests`)

Typed child: `trafficControlRequest`. Mainline-scoped single
access point — not a from/to segment.

| Field          | Required | Default |
| -------------- | -------- | ------- |
| `pipeSystem`   | Yes      | Sewer   |
| `accessType`   | Yes      | —       |
| `accessId`     | Yes      | —       |
| `reason`       | Yes      | —       |

### Repair request (`POST /repair-requests`)

Typed child: `repairRequest`. Equipment-scoped, not pipe-scoped —
no locator.

| Field               | Required | Default |
| ------------------- | -------- | ------- |
| `equipmentAffected` | Yes      | —       |
| `description`       | Yes      | —       |

### Note (`POST /notes`)

Project-wide free-form note. No locator.

| Field  | Required | Default |
| ------ | -------- | ------- |
| `text` | Yes      | —       |

### Address note (`POST /address-notes`)

Property-bound note. For pre-work survey observations like
"existing cleanout spotted on south side." No `lateralId` /
`branchId` — pipe-level commentary belongs on the inspection
entry's base `notes`.

| Field     | Required | Default |
| --------- | -------- | ------- |
| `address` | Yes      | —       |
| `text`    | Yes      | —       |

## Shared sub-shapes

`AddressInput`, `MainlineTapInput`, and `BranchTapInput` are defined in [`entry-storage.md`](entry-storage.md) "I/O shape" and the Tap shape sections — those are the canonical I/O shapes. `building` is per-row on the inspection/tap, never part of `AddressInput` (Rule 5 in [`addresses-laterals-branches.md`](../pipe-tree/addresses-laterals-branches.md)).

## Access points — `(type, id)` pair

Every access-point field in every form is `{ type: AccessPointType | null, id: string }`
where `type` is an `AccessPointType` enum value and `id` is the
operator-entered identifier. Stored on the typed child as
`fromType` / `fromId` (and `toType` / `toId`, or `accessType` /
`accessId` for TC) — the enum literal IS the column value, no FK
indirection.

**ID requirement is type-driven.** Some access-point types are
singletons-per-context with no instance ID; others are numbered and
must carry one. The partition lives on `AccessPointTypeMeta`
([`src/lib/enum-metadata.ts`](../../src/lib/enum-metadata.ts))
via its `requiresId` flag:

| `requiresId: false` (id is `""`) | `requiresId: true` (id non-empty) |
| -------------------------------- | --------------------------------- |
| `M` (Mainline)                   | `CO` (Cleanout)                   |
| `F` (Foundation)                 | `B` (Branch)                      |
| `PL` (Property Line)             | `CAP` (Cap)                       |
|                                  | `EWZ` (End of Work Zone)          |

The form lets the operator leave `id` blank; the per-type Zod schema
on the server enforces the rule via `.superRefine(refineAccessPointPair)`
(or `refineSingleAccessPoint` for TC) — so `M → F` validates with both
ids empty, `CO → CAP` requires both filled, and a type-mismatched
empty surfaces as `lateralInspection.fromId: ID required for this
access point type` via the form's field-aware error display.

Type dropdown filtering: each typed form passes only the
`AccessPointType` enum values that apply to its pipe flavor —
`MAINLINE_ACCESS_POINT_TYPES` / `LATERAL_ACCESS_POINT_TYPES` from
[`src/lib/access-points/access-points.ts`](../../src/lib/access-points/access-points.ts), which derive from
`AccessPointTypeMeta` (`appliesToMainline`, `appliesToLateral`). No
"scope-flexible" form with a nested pipe picker.

ID suggestions: merged from a project-scoped API query
(`/api/projects/{id}/access-point-ids`, see
[`access-point-scoping.md`](access-point-scoping.md)) + sibling
entries in the current submission.

## Data flow (per typed form)

Each typed form writes through these paths. No shared
`POST /drafts` / `POST /entries` flow; each form hits its typed
endpoints directly.

| Path                                              | When                           | Body shape                                    |
| ------------------------------------------------- | ------------------------------ | --------------------------------------------- |
| `POST /drafts`                                    | New draft created              | `{ entryType, data: typed form state }` jsonb |
| `PATCH /drafts/{id}`                              | Auto-save (debounced)          | `{ data: typed form state }`                  |
| `POST /<type>` with `fromDraftId` in body         | Finalize draft                 | Typed create input + `fromDraftId`; server deletes draft atomically |
| `PATCH /<type>/{entryId}`                         | Edit finalized entry           | `{ base?, <typedChild>?: <Type>Patch }`       |

Typed values flow end-to-end: form holds enum literals (e.g.
`AccessPointType.MH`, `ResultCode.success`, `PipeSystem.sewer`),
API receives the same shapes, DB stores them as the matching
Postgres enum values. No string-name intermediate, no FK
indirection on the closed dev-controlled sets; labels are
render-time only via `src/lib/enum-metadata.ts`
(`AccessPointTypeMeta`, `ResultCodeLabel`, `PipeSystemLabel`, etc.).

## Out of scope

- **Carryforward** — what data carries from the previous entry. See
  [`carryforward.md`](carryforward.md).
- **Access point ID scoping** — how the suggestion dropdown is
  derived. See [`access-point-scoping.md`](access-point-scoping.md).
- **Photo slots and requirements** — see
  [`photo-capture.md`](photo-capture.md).
- **Draft auto-save mechanics + conflict resolution** — see
  [`multi-device-editing.md`](multi-device-editing.md).
