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
  - src/app/api/submissions/[id]/route.ts
  - src/app/api/submissions/[id]/submit/route.ts
stability: current
---

# Entry API surface

Typed per-entry HTTP surface. URL path is the type discriminator;
body is the specific typed variant for that path.

See also:

- [`entry-storage.md`](entry-storage.md) — DB schema, I/O shape,
  write/read layers, CTI discipline.
- [`src/lib/submissions/entries/`](../../src/lib/submissions/entries)
  — one file per typed entry. Each file holds that type's
  `Input`, `Patch`, `readInclude`, `Read` type, `createX`, and
  `updateX`. Plus `shared.ts` (base fields, `resolveProperty` —
  the find-or-create primitive `/api/projects/{id}/properties`
  wraps), `load.ts` (`LoadedEntry` union + `loadSubmissionEntries`
  merger), and `format.ts` (display primitives over `LoadedEntry`
  consumed by mixed-type renderers).

## Principles

- One endpoint per typed child per verb. 20 types → 60 endpoints (POST + PATCH + DELETE), fully symmetric. URL path is always the type discriminator — mis-routed calls 404, never silently succeed.
- Draft finalize is `fromDraftId` on the typed POST — no per-type finalize endpoint.

CTI write/read discipline (no unions, no flatteners, no generic dispatchers) is canonical in [`entry-storage.md`](entry-storage.md) "CTI discipline".

## Endpoints

All paths are under `/api/submissions/{submissionId}`.

### Create + update + delete per type

Fully symmetric — each type lives at `/<type>` (plural,
kebab-case) with all three verbs routing to that path. `POST`
operates on the collection, `PATCH` / `DELETE` on a specific
`{entryId}` under it.

| Type                      | Base path                                                  |
| ------------------------- | ---------------------------------------------------------- |
| mainline_inspection       | `/api/submissions/{submissionId}/mainline-inspections`     |
| lateral_inspection        | `/api/submissions/{submissionId}/lateral-inspections`      |
| branch_inspection         | `/api/submissions/{submissionId}/branch-inspections`       |
| customer_access           | `/api/submissions/{submissionId}/customer-accesses`        |
| mainline_jetting_request  | `/api/submissions/{submissionId}/mainline-jetting-requests`|
| lateral_jetting_request   | `/api/submissions/{submissionId}/lateral-jetting-requests` |
| branch_jetting_request    | `/api/submissions/{submissionId}/branch-jetting-requests`  |
| mainline_jetting          | `/api/submissions/{submissionId}/mainline-jettings`        |
| lateral_jetting           | `/api/submissions/{submissionId}/lateral-jettings`         |
| branch_jetting            | `/api/submissions/{submissionId}/branch-jettings`          |
| lateral_cleaning          | `/api/submissions/{submissionId}/lateral-cleanings`        |
| branch_cleaning           | `/api/submissions/{submissionId}/branch-cleanings`         |
| lateral_cleanout_request  | `/api/submissions/{submissionId}/lateral-cleanout-requests`|
| branch_cleanout_request   | `/api/submissions/{submissionId}/branch-cleanout-requests` |
| lateral_cleanout_install  | `/api/submissions/{submissionId}/lateral-cleanout-installs`|
| branch_cleanout_install   | `/api/submissions/{submissionId}/branch-cleanout-installs` |
| traffic_control_request   | `/api/submissions/{submissionId}/traffic-control-requests` |
| repair_request            | `/api/submissions/{submissionId}/repair-requests`          |
| note                      | `/api/submissions/{submissionId}/notes`                    |
| address_note              | `/api/submissions/{submissionId}/address-notes`            |

Verb map for every row above:

- `POST <base>` — create
- `PATCH <base>/{entryId}` — update
- `DELETE <base>/{entryId}` — delete + audit with typed label

### DELETE handler pattern (per type)

Hard-delete + transactional `submission_entry_deleted` event:

1. Locate via the shared `loadEntry(submissionId, entryId)` helper, which filters `SubmissionEntry` by `id`, `submissionId`, and `entryType`. 404 on mismatch. The route doesn't filter on the typed child directly — `loadEntry` is the canonical guard.

   ```ts
   const entry = await loadEntry(submissionId, entryId);
   if (!entry) return notFound("Lateral inspection");
   ```

2. Snapshot the typed-child row WITH its full read include (the deletion event's `payload.before` is the only surviving record of what existed, so it has to be complete — base entry + relations + attachments).

   ```ts
   const before = await prisma.lateralInspection.findUnique({
     where: { id: entryId },
     include: lateralInspectionReadInclude,
   });
   ```

3. Record the deletion event AND hard-delete in one transaction. recordEvent fires BEFORE the delete so a partial-failure rolls back to "entry intact, no audit row" rather than the unrecoverable "entry gone, no audit row".

   ```ts
   const eventContext = await currentContext(ctx);
   await prisma.$transaction(async (tx) => {
     await recordEvent({
       client: tx,
       action: EventAction.submission_entry_deleted,
       target: { type: EventTargetType.submission_entry, id: entryId },
       payload: { before },
       ...eventContext,
     });
     await tx.submissionEntry.delete({ where: { id: entryId } });
   });
   ```

   Prisma `onDelete: Cascade` on the typed-child, `MainlineTap`, `BranchTap`, and `Attachment` relations cleans up dependents automatically. Photo blobs stay on disk — physical cleanup is a separate concern (see [`../platform/file-storage.md`](../platform/file-storage.md) § Delete).

Why hard-delete:

- The `Event` audit row survives the entry's deletion: `Event.targetId` is a plain integer with no FK back to `SubmissionEntry`, so the row stays even after the entry is gone. The deletion event's `payload.before` snapshot IS the durable record.
- Reads stay clean — no `deletedAt: null` filter to forget on every new query path.
- Delta endpoint surfaces deletions by querying `Event` for `submission_entry_deleted` rows with `recordedAt > since` and `payload.before.entry.submissionId = <id>` (the typed-child snapshot nests the base SubmissionEntry under `entry`; see [`../architecture/submission-editor-state.md`](../architecture/submission-editor-state.md) § "Transport"), so other devices learn about deletes without a full refetch.

Service tokens: only the three inspection `DELETE` endpoints
allow token auth. All other DELETE routes are session-only.

Mixed read: `GET /api/submissions/{submissionId}` returns the
submission header + `loadSubmissionEntries(submissionId)` output
(the typed-discriminated-union list) + drafts + files.

Single-entry re-fetch after POST / PATCH: the route handler does a
targeted `prisma.<child>.findUnique({ where: { id }, include:
<child>ReadInclude })` and returns that. No `entryWithRelationsInclude`.

### Request / response shapes

POST body matches the `<Type>Input` type for the path's type,
plus the base fields:

```ts
// POST /mainline-inspections
{
  sortOrder: number;
  notes: string | null;
  mainlineInspection: {
    pipeSystem: PipeSystem;
    fromType: AccessPointType; fromId: string;
    toType: AccessPointType; toId: string;
    direction: Direction;
    isContinuation: boolean;
    distance: number;
    resultCode: ResultCode;
    depthFrom: number | null;
    depthTo: number | null;
    visualOnly: boolean;          // false = Camera (crawler/push); true = Visual (surface-only). See visual-inspection-mode.md.
    taps: Array<{
      propertyId: number;      // pre-resolved by AddressInput on the form side
      building: string | null;
      lateralId: string;
      location: number;
      obligationLevel: TapObligationLevel;
    }>;
  };
  fromDraftId?: number;        // finalize-from-draft in one transaction
}
```

Address-bearing types (lateral / branch inspection, customer access,
all jetting / cleaning / cleanout / address-note variants) carry
`propertyId: number` directly. The form resolves Property eagerly via
`POST /api/projects/{id}/properties` before submit; per-type writes
take the resolved id and skip resolution. Mainline inspection has no
top-level address; only its `taps[]` carry propertyIds.

See `/api/projects/{id}/properties` below for the find-or-create
contract.

PATCH body is the field-level optimistic-locking `patches` shape per
[`multi-device-editing.md`](multi-device-editing.md) — flat map keyed
by `<bucket>.<field>` with `{ from, to }` baselines:

```ts
// PATCH /lateral-inspections/{entryId}
{
  patches: {
    "base.notes":                    { from: null, to: "clean run" };
    "lateralInspection.distance":    { from: 40, to: 42 };
    "lateralInspection.building":    { from: null, to: "ADU" };
    "lateralInspection.propertyId":  { from: 123, to: 456 };
    // Wholesale-replace arrays: `from` and `to` carry the full shape.
    "lateralInspection.branches": {
      from: [{ propertyId: 1, building: null, branchId: "B1", location: 10 }],
      to:   [{ propertyId: 1, building: null, branchId: "B1", location: 15 }]
    };
    // Mainline inspection uses `mainlineInspection.taps` in the same
    // wholesale-replace shape (MainlineTapInput[]).
  };
}
```

Bucket is `base` (only `notes`) or the typed child's wire key
(`lateralInspection`, `mainlineInspection`, `customerAccess`, …). The
server loads the current row, compares each `from` to its current
value by deep equality, and on any mismatch returns 409 with
`{ type: "/errors/field-conflict", conflicts, current }` where
`current` echoes the full bucket-prefixed row so the client can
render the Mine-vs-Theirs modal without a follow-up GET. On success
every `to` applies in one transaction and the route audits a
`changes` JSON keyed by the same `<bucket>.<field>` paths.

`base.*` only carries `notes`. PM-workflow columns (`qcStatus`,
`qcNotes`, `videoReceived*`, `mapUpdated*`) live on the inspection
typed children and are written via dedicated endpoints (`/accept`,
`/qc`, `/verify`), not via the entry PATCH — see
[`entry-storage.md`](entry-storage.md) "PM verification columns" for
the full mapping.

Response is the re-fetched typed row with full read includes
(property, taps, files). Closed dev-controlled sets serialize
as their enum string value — no lookup join needed.

### Zod schemas

Co-located with the types they validate — each
`src/lib/submissions/entries/<type>.ts` file exports both the TS
`Input` / `Patch` types AND the matching `z.object(...)` schemas.
One type, one file, everything about it.

- `<type>CreateSchema` — validates POST body:
  `{ sortOrder, notes, <typedChild>: Input, fromDraftId? }`.
- `<type>PatchSchema` — validates PATCH body: `{ patches }` (the
  shared `patchesSchema` from `src/lib/submissions/patches.ts`). The
  schema itself just guards the envelope; the route handler
  per-field reads the current row, compares each `from`, splits the
  patches by bucket (see `splitPatchesByBucket` in
  `src/lib/submissions/entry-patches.ts`), and routes the `to` values
  through the existing `update<Type>(tx, { base, child, branches? | taps? })`.

Each schema is an independent `z.object(...)` with no
discriminator. The route handler imports the specific schema it
needs. No discriminated-union Zod, no shared entry-schemas.ts
file. An invalid shape is rejected before the route handler runs.

### Cross-field refinements

Per-type create schemas that touch access points use shared
`.superRefine` helpers from `entries/shared.ts` to enforce
type-driven invariants the per-field validators can't express:

- `refineAccessPointPair(val, ctx)` — for the
  `(fromType, fromId, toType, toId)` pair on inspection-style
  schemas (mainline / lateral / branch inspection + mainline jetting +
  mainline jetting request). Issues a per-field error on `fromId` or
  `toId` when the corresponding type's `requiresId === true` but the
  id is empty.
- `refineSingleAccessPoint(val, ctx)` — same idea for traffic-control's
  single `(accessType, accessId)`.

Apply via `z.object({...}).superRefine(refineAccessPointPair) satisfies
z.ZodType<XInput>`. `fromId/toId/accessId` declare as `z.string()` (no
`.min`); the refinement handles non-empty enforcement. Patch schemas
don't run the refinement — partial updates can omit the type/id pair.

Adding a new typed-child schema with access-point fields means using
the matching helper. Don't rebuild the type-aware validation per
schema; the helper IS the spec.

## Property find-or-create

`POST /api/projects/{id}/properties` — eager Property resolution.
The form-side `AddressInput` component calls this the moment the
operator confirms an address (Places autocomplete pick or manual pin
save) and stores the returned propertyId in form state. Subsequent
per-type entry POSTs / PATCHes carry that propertyId directly.

Body matches the `AddressInput` shape:

```ts
{
  houseNumber: string;
  streetName: string;
  placeId: string | null;
  latitude: number;
  longitude: number;
}
```

Response is the resolved Property:

```ts
{
  id: number;
  houseNumber: string;
  streetName: string;
  placeId: string | null;
  latitude: number;
  longitude: number;
}
```

Wraps `resolveProperty(tx, projectId, address)` from
`entries/shared.ts` — match by `placeId` first, then by
`(streetName, houseNumber)` tuple, create on miss. This endpoint is
its only production caller; per-type writes take a `propertyId`
input and skip resolution.

## Submit validation gates

`POST /api/submissions/{id}/submit` enforces five gates in order. All must pass or the submission stays in draft.

1. **No outstanding drafts.** Every `DraftEntry` on the submission must be finalized or discarded before submitting. Partial work can't ship.
2. **At least one entry.** Empty submissions are rejected.
3. **Submission-scope attachment requirements.** Every required submission-scoped category (driven by `SubmissionAttachmentRequirements` in `src/lib/enum-metadata.ts` — Map today) must have its `minCount` satisfied by non-deleted `Attachment` rows. The gate reports the missing categories by label.
4. **Per-entry attachment requirements.** Every entry's required categories (defined by `EntryAttachmentRequirements[entryType]` in `src/lib/enum-metadata.ts` — entry type IS the pipe type, no separate pipeType scope) must have their `minCount` satisfied. The gate reports which entries are missing which categories, with a label (`from→to` for mainline-shaped types, address/lateralId/branchId for address-bearing types) derived inline via a typed narrow on `entryType` — no shared locator helper.
5. **Stamp `submittedAt`.** Not a gate — always passes. The submit instant is recorded on `Submission.submittedAt` (the work-day stays on `workDate`). Lateness is **derived** from `submittedAt` + `workDate` + `hardCutoffTime` on read (`deriveIsLate` in `src/lib/timezone.ts`) — there is no stored `isLate` column; the moment is the source of truth.

## Routing pattern (every typed POST)

```ts
// src/app/api/submissions/[id]/mainline-inspections/route.ts
import {
  createMainlineInspection,
  mainlineInspectionCreateSchema,
  mainlineInspectionReadInclude,
} from "@/lib/submissions/entries/mainline-inspection";

export async function POST(request, { params }) {
  const ctx = await getApiContext(request);
  if (!ctx) return unauthorized();

  const submissionId = parseId((await params).id);
  if (!submissionId) return badRequest("Invalid ID");

  const log = await prisma.submission.findUnique({ where: { id: submissionId } });
  if (!log) return notFound("Submission");
  if (!canAccessOwn(ctx, log.userId)) return forbidden();

  const parsed = mainlineInspectionCreateSchema.safeParse(await request.json());
  if (!parsed.success) return zodError(parsed);

  const maxOrder = await prisma.submissionEntry.aggregate({
    where: { submissionId },
    _max: { sortOrder: true },
  });
  const sortOrder = parsed.data.sortOrder ?? (maxOrder._max.sortOrder ?? -1) + 1;

  const entryId = await prisma.$transaction(async (tx) => {
    const id = await createMainlineInspection(tx, {
      submissionId,
      projectId: log.projectId,
      sortOrder,
      notes: parsed.data.notes,
      input: parsed.data.mainlineInspection,
    });
    if (parsed.data.fromDraftId) {
      await finalizeDraft(tx, {
        draftId: parsed.data.fromDraftId,
        entryId: id,
      });
    }
    return id;
  });

  const created = await prisma.mainlineInspection.findUnique({
    where: { id: entryId },
    include: mainlineInspectionReadInclude,
  });

  await recordEvent({
    action: EventAction.submission_entry_created,
    target: { type: EventTargetType.submission_entry, id: entryId },
    payload: { after: created },
    ...(await currentContext(ctx)),
  });

  return NextResponse.json(created, { status: 201 });
}
```

No switch, no dispatcher, no shared "createEntryForRoute" helper
wrapping these steps. The route handler is small because its
concerns are small. `finalizeDraft` (called above when `fromDraftId`
is set) is itself soft-delete: it sets `DraftEntry.removedAt` and
populates `finalizedAsEntryId` with the new entry's id, leaving a
tombstone so devices still editing the discarded draft can resolve
it to a 410 Gone response carrying the entry id.

PATCH follows the same pattern with `updateX(tx, ...)` instead of
`createX`, plus `recordEvent({ action: EventAction.submission_entry_updated })`
with `payload: { before, after }`. DELETE follows the hard-delete
pattern documented in § "DELETE handler pattern (per type)" above —
`loadEntry`, snapshot typed-child with full readInclude, then a tx
combining `recordEvent({ action: EventAction.submission_entry_deleted, payload: { before } })`
and `tx.submissionEntry.delete()`.

## Client editor call-site pattern

The editor's "Save" handler knows the type of the form it's saving.
It calls the matching typed POST directly:

```ts
// when saving a mainline inspection draft
await fetch(`/api/submissions/${submissionId}/mainline-inspections`, {
  method: "POST",
  body: JSON.stringify({
    sortOrder, notes, mainlineInspection, fromDraftId,
  }),
});
```

The type→URL mapping is a constant in the editor, one entry per
form component. No "which endpoint do I POST to" switch deep in a
helper; the form component IS the discriminator.

Same for PATCH — each typed edit form calls its own PATCH URL.

## Service tokens

Service tokens reach only the three inspection endpoints
(`/mainline-inspections`, `/lateral-inspections`, `/branch-inspections`), and
only on **POST and DELETE** (the create + hard-delete the companion app needs to
ingest inspections) — these carry `allowServiceToken`, which the factory maps to
`policies.authenticated`. The field-level **PATCH is always session-only**, as is
every action entry (jetting, cleaning, cleanout, TC, repair, note). The gate is
the route's identity policy; the per-row scope check (`canAccessSubmission`)
runs after.

## Openapi

The typed-entry operations aren't hand-annotated — they're generated
programmatically from a single registry in
[`src/lib/openapi/entry-operations.ts`](../../src/lib/openapi/entry-operations.ts):
one row per entry type produces its POST / PATCH / DELETE operations plus three
component schemas (`<Type>Create`, `<Type>Patch`, `<Type>Entry`) derived from the
per-type Zod create/patch schemas and `READ_SCHEMA_BY_ENTRY_TYPE`. There's no
`@openapi` JSDoc in the route files and no shared `SubmissionEntry` schema — one
schema per typed input, off the same Zod the runtime validates with.
