---
implementedBy:
  - src/app/(dashboard)/submissions/[id]/submission-helpers.ts
stability: current
---

# Carryforward

What data carries from prior entries into a new one. Reduces
repetitive typing without pre-filling values that would be wrong
often enough to cost the operator more than they save.

## Principle: wrong-once trumps right-many

A field carries forward only if **being wrong has near-zero cost**
to the operator. Two cases meet that bar:

1. The operator was going to overwrite the value anyway when wrong
   (the address — when you move properties, you re-search regardless,
   so a stale pre-fill costs nothing).
2. The value is a session preference that rarely changes within a
   session (the pipe system — sewer or storm for stretches).

Everything else stays explicit. A field that's right 70% of the
time still has to be cleared 30% of the time, and that
clear-then-type step is friction the operator wouldn't have if the
field were blank to start. Operators carry the rest of the context
(which segment, which direction) in their heads — the system's
job is to default to the lowest-friction starting state, not to
guess.

## Implementation: per-kind narrowing, no shape abstraction

Each typed entry kind is its own `<Type>FormState`; carryforward
runs against the editor's `LoadedEntry[]` (the discriminated union
returned by `loadSubmissionEntries`) and merges only the fields
the destination kind actually has. No "locator shape" indirection,
no shared "extract these N fields from any prior entry" helper —
ONE inline `switch (e.kind)` over prior entries that accumulates
the few values that can carry, ONE merge into the new entry's
defaults filtered by what the destination kind accepts.

`applyCarryforward(defaults, entries)` in
[`submission-editor.tsx`](../../src/app/(dashboard)/submissions/%5Bid%5D/submission-editor.tsx)
is the canonical impl. The function:

1. Walks `entries` newest-first.
2. For each prior entry, narrows on `e.kind` and reads only the
   carry-eligible fields its kind exposes (address from
   address-bearing kinds, `lateralId` from lateral/branch-shaped
   kinds, `branchId` from branch-shaped kinds, `direction` from
   `lateralInspection`/`branchInspection`, `pipeSystem` from the
   kinds that carry it).
3. Each accumulator slot fills the first time a source is seen;
   later (older) entries don't override.
4. Walks halt early once every wanted slot is filled.
5. Merges accumulated sources into `defaults` only where the
   destination kind's `<Type>FormState` shape has the matching
   field.

No `getAddressFromEntry(entry)` / `getLateralIdFromEntry(entry)` /
etc. helpers — the switch is right there in `applyCarryforward`,
visible at the call site, narrowing each prior entry's typed
fields directly.

## Sourcing: the operator's own sequence, not the merged timeline

Carryforward captures *operator intent* — "what I just did." The
editor store's `entries` is the **change-stream-merged** multi-device
timeline, which includes entries colleagues add on other devices to
the same submission. Walking that directly meant a colleague's
synced-in entry could pre-fill *their* address/IDs into this
operator's next entry — exactly the not-noticed-wrong-value cost the
wrong-once principle forbids.

The call site therefore filters the walk by the store's
`remoteEntryIds` provenance ledger:

- The `changesMerged` reducer marks any upserted entry id that wasn't
  previously in local state — the same condition that drives the
  arrival glow, but durable (glows drain after their cue).
- Local authorship un-marks: `draftFinalized` and `entryEdited`
  remove the id, which also closes the race where a poll echoes this
  device's own just-created entry before its POST response
  dispatches.
- The ledger persists per-tab in `sessionStorage`
  (`editor-store/remote-provenance.ts`), so a same-tab reload
  mid-shift keeps the exclusion. A fresh tab/device starts empty and
  walks everything — `SubmissionEntry` deliberately carries no
  creator column (attribution lives in the audit log), so cross-tab
  attribution has no client-visible data source; that residual case
  is accepted.

Display lookups (e.g. the property cache) deliberately do NOT use
this filter — they want the live merged view. The split is
intent-capture (own sequence) vs. display (merged timeline).

## What carries

### Always — the session preferences

These ride on every applicable destination kind:

- **`pipeSystem`** — sourced from the most-recent prior MAINLINE
  entry (inspection, jetting request, jetting) or traffic control;
  carried into the mainline kinds only (traffic control provides but
  receives nothing — it carries no fields in). **Lateral/branch
  kinds are outside the pipeSystem carry in both directions**:
  laterals are sewer-only (their schemas pin `pipeSystem = sewer`
  and the forms render no picker), so carrying INTO them would
  invisibly overwrite the pin, and sourcing FROM them would flip a
  storm mainline session back to sewer after any lateral detour.
  Drops silently into kinds without the column (cleanings, cleanout
  requests/installs, customer access, notes, repair).
- **`direction`** — only carried into `lateralInspection` /
  `branchInspection` (where it's session-sticky — operators run
  the same direction at most addresses). Mainline always defaults
  to upstream and does NOT carry direction (downstream is an
  explicit choice each run). Cleanings / jettings / cleanouts /
  customer-access don't have a direction.
- **`visualOnly`** — sourced from the most-recent prior inspection
  (mainline / lateral / branch). Carried into the three inspection
  kinds; drops silently into the other kinds that don't have the
  field. Operators tend to do a stretch of one mode at a time
  (a morning of visual storm checks, then crawler inspections after
  lunch) so the per-session stickiness is a feature; the mode pill
  at the form header is right there if the next entry needs to
  flip back. See [`visual-inspection-mode.md`](visual-inspection-mode.md).

### Address + pipe-identifier carryforward

For destination kinds that have an `address` field, a `lateralId`,
or a `branchId`, the carryforward walk picks each from the most
recent prior entry whose kind exposes that field:

| Source kind                                                                 | Provides                                            |
| --------------------------------------------------------------------------- | --------------------------------------------------- |
| `lateralInspection`                                                         | address · lateralId · direction · visualOnly        |
| `branchInspection`                                                          | address · lateralId · branchId · direction · visualOnly |
| `customerAccess`                                                            | address                                             |
| `lateralJettingRequest` / `lateralJetting` / `lateralCleaning` / `lateralCleanoutRequest` / `lateralCleanoutInstall` | address · lateralId          |
| `branchJettingRequest` / `branchJetting` / `branchCleaning` / `branchCleanoutRequest` / `branchCleanoutInstall`     | address · lateralId · branchId |
| `addressNote`                                                               | address                                             |
| `mainlineInspection`                                                        | pipeSystem · visualOnly                             |
| `mainlineJettingRequest` / `mainlineJetting`                                | pipeSystem                                          |
| `trafficControlRequest`                                                     | pipeSystem                                          |
| `repairRequest` / `note`                                                    | nothing                                             |

Once the new entry's defaults are populated, the merge step copies
each source value into the destination ONLY if the destination
kind's `<Type>FormState` has the field. A new
`lateralCleanoutRequest` form (which has `address` and `lateralId`
but no `branchId`) silently drops the `branchId` source value.

**Address fields carry as a unit.** `propertyId`, `houseNumber`,
`streetName`, `placeId`, `latitude`, `longitude` come from the same
source row — splitting them risks a "ghost address" with display
fields filled but `propertyId`/`placeId`/`latitude`/`longitude`
stripped, which downstream consumers can't tell from a manual
override (and which would block submit, since `requirePropertyId`
gates on a non-null id). Once the form is open the operator can
edit each field; selecting a new address re-resolves a fresh
`propertyId` via `/api/projects/{id}/properties`.

`building` is per-row, not part of the address bundle — see [`addresses-laterals-branches.md`](../pipe-tree/addresses-laterals-branches.md) Rule 5. It carries forward independently when the destination form has a `building` field; otherwise the merge silently drops it.

**`trafficControlRequest` carries only `pipeSystem`.** It has no
`address`, no `lateralId`, no `branchId` — and even `pipeSystem`
is intentionally not given high priority because TC requests are
infrequent and per-event enough that guessing wrong on the system
would cost the operator more than typing it.

## What does not carry

- **`fromType` / `toType` / `fromId` / `toId`** — segment
  endpoints. Operators want explicit control. Carrying type-pairs
  would be right most of the time on a single mainline run but
  the wrong-once friction of flipping a type when a run ends
  differently outweighs the savings. The access-point ID dropdown
  surfaces relevant values at scope — see
  [`access-point-scoping.md`](access-point-scoping.md).
- **`direction`** on `mainlineInspection` — operators run
  upstream the vast majority of the time; downstream is an
  explicit choice. Always defaulting to upstream is right more
  often than carrying.
- **`resultCode`** — per-entry by definition.
- **`distance`, `passes`, `depthFrom`, `depthTo`** — per-entry
  measurements.
- **`notes`, `text`, `description`, `reason`** — narrative
  fields. Per-entry.
- **`isContinuation`** — explicit per-entry claim. Default false.
- **Action-specific fields** (`outcome`, `scheduledReturn`,
  `cleaningMethod`, `surfaceType`, `materials`,
  `installLocation`, `equipmentAffected`, `dewatering`,
  `plugRequired`, `plugUsed`, `lateralDepth`, etc.) — per-event.

## Bugs this kills

Pre-CTI, the bag-of-fields carryforward could leak `branchId` into a `lateralCleanoutRequest` (silently scoping it to the wrong pipe) or leak `lateralId` into a `mainlineJetting`. Post-CTI those destination form states have no such field, and the merge step copies only fields the destination kind exposes — so the leak class is structurally impossible.

## Special entry points

### Start lateral from tap

When the operator drills down from a mainline tap to add a lateral
inspection (the one tap-driven create path that exists today), the
carryforward overrides the general walk:

- Address fields from **the tap**, not from the latest matching
  prior entry.
- `lateralId` from the tap.
- `latitude` / `longitude` from the tap.
- `pipeSystem` from the parent mainline entry.

The operator is explicitly drilling into a specific tap, so the
tap's identity wins. Same for "start branch from branch tap" on a
lateral inspection.
