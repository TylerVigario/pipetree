---
implementedBy:
  - src/lib/submissions/patches.ts
  - src/lib/submissions/entry-patches.ts
  - src/lib/submissions/merge-changes.ts
  - src/lib/submissions/draft-finalize.ts
  - src/lib/submissions/editor-store/
  - src/app/api/submissions/[id]/changes/route.ts
  - src/app/(dashboard)/submissions/[id]/use-change-stream.ts
  - src/app/(dashboard)/submissions/[id]/use-draft-entry-form.ts
  - src/app/(dashboard)/submissions/[id]/conflict-modal.tsx
stability: current
---

# Multi-device editing

How the submission editor stays coherent when the same submission is
open on two devices at once — crews where one operator is typing
entries while another uploads photos, or the operator moving between
a phone and a tablet.

## Principles

1. **Additive changes never conflict.** New entries / drafts / attachments
   from another device appear in the list without user prompt.
2. **In-progress local edits are sacred.** Background change-stream
   fetches (SSE-triggered or polling-fallback) MUST NOT overwrite a
   field the user is currently focused on or has unsaved keystrokes
   in.
3. **Field-level optimistic locking.** Every write carries per-field
   baselines `{ from, to }`. Server applies each field iff its current
   value matches `from`; mismatched fields come back in a conflict
   response. Two devices editing different columns of the same row
   merge silently.
4. **Same-field conflicts block, don't clobber.** When a save returns
   field-level conflicts (or a change-stream fetch detects divergence
   on a record the operator is actively editing), a blocking modal takes
   over immediately — no dismiss button, no keep-working path. The
   operator either takes the server's version or overrides with
   theirs, then the modal goes away. A hard-refresh is always the
   escape hatch.
5. **Drafts use the same contract as entries.** Draft JSON blobs get
   treated as a typed-form field map for patching, same nested-path
   shape as entries.
6. **Polling pauses when invisible or offline.** No wasted bandwidth;
   no surprise refreshes while the app is backgrounded.

## Server-side contract

### Field-level patch body — nested paths

All mutating endpoints that touch records editable from multiple
devices use a uniform patch shape with **nested-path keys** keyed
on `<bucket>.<field>`:

```json
{
  "entryType": "lateral_inspection",
  "patches": {
    "base.notes":                  { "from": null, "to": "clean run" },
    "lateralInspection.distance":  { "from": 40,   "to": 42 },
    "lateralInspection.lateralId": { "from": "L1", "to": "L2" },
    "lateralInspection.propertyId": { "from": 41, "to": 57 }
  }
}
```

`<bucket>` is `base` (only `notes`) or the typed child
key for that entry's type (`mainlineInspection`,
`lateralInspection`, `customerAccess`, etc.). PM-workflow fields
(`qcStatus`, `qcNotes`, `videoReceived*`, `mapUpdated*`) live on
the inspection typed children and patch via their dedicated routes
(`/accept`, `/qc`, `/verify`), not via this generic shape.
`entryType` is the tag; it never appears in `patches` because the
type is immutable on an existing row.

Address changes patch **`propertyId`** as a plain leaf — the form
resolves the Property eagerly via `/api/projects/{id}/properties`
and sends the resulting id, so the wire never carries a whole
`AddressInput` tuple and the PATCH path does **no** server-side
`resolveProperty`. Tap arrays
(`mainlineInspection.taps`, `lateralInspection.branches`) stay
**wholesale replace** — the full array is the patch value.

Server behavior:

1. Load the current base row + typed child row (via the typed
   Prisma client call for the URL's type).
2. Resolve each `<bucket>.<field>` patch against the right row:
   - `base.*` → compare against the base row.
   - `<child>.*` → compare against the typed child row.
     `propertyId` is just another `<child>.*` leaf — no special
     address handling.
3. For each pair, compare current value to `from` using deep
   equality (handles nulls, numbers, strings, nested JSON).
4. If every `from` matches → apply every `to` in one write.
   Return 200 with the updated row.
5. If any `from` mismatches → apply no writes. Return 409 with
   the list of conflicting fields keyed by nested path and the
   server's current values:

   ```json
   {
     "type": "/errors/field-conflict",
     "title": "Conflicting edits",
     "status": 409,
     "conflicts": [
       { "field": "lateralInspection.distance", "clientFrom": 40, "serverNow": 45 }
     ],
     "current": { ...full row with server's current state... }
   }
   ```

No `updatedAt` header or row-level version check. Baselines are the
lock.

### Draft PATCH

`PATCH /api/submissions/{id}/drafts/{draftId}` accepts the same
`patches` shape. The draft blob now matches the typed form state
(see [`entry-form.md`](entry-form.md) § Form state contract);
nested paths inside the blob (`lateralInspection.distance`) are
compared by deep equality on the sub-objects. Unknown keys are
allowed (drafts are schemaless by design).

### Submission PATCH

`PATCH /api/submissions/{id}` edits row-level columns
(`notes`, `workDate`, `projectId`, `truckId`). Same
`patches` shape; field keys are bare column names since there's no
typed-child split here. Operator-change (`userId`) is PM+-only and
keeps its existing permission check on top of the field-level
lock.

### Entry PATCH

`PATCH /api/submissions/{id}/<type>/{entryId}` — one per typed
child (see [`entry-api-surface.md`](entry-api-surface.md)). Body
is the `patches` shape with nested-path keys per the contract
above. Taps and branches stay wholesale-replace arrays.

### Draft POST (finalize) — 404 → 410 distinction

When device A finalizes a draft, device B's subsequent finalize hits
a still-present row whose `removedAt` is non-null. Return 410 Gone
with `{ "type": "/errors/draft-finalized", "finalizedEntryId": 123 }`
so the UI can navigate or merge rather than showing a generic 404.

`DraftEntry.removedAt` unifies finalize AND discard into one cursor —
both transitions set `removedAt`, finalize additionally sets
`finalizedAsEntryId`. The active-draft snapshot filter is
`removedAt IS NULL`; the delta endpoint reads
`removedAt > since` to surface deletions. Distinguishing the two
gone-states reads `finalizedAsEntryId`: non-null = finalized
(410 with the entry id), null + removedAt set = discarded
(410 with `finalizedEntryId: null`). The PATCH and finalize
routes recheck `removedAt` so an in-flight save against a draft
that was just removed fails cleanly instead of patching a tombstone.

**Own-vs-peer disambiguation (client side).** A 410 — or the held
draft landing in the delta `deleted` channel — does NOT always mean a
_peer_ removed the draft. The device's own finalize / discard
tombstones the draft locally (`pendingDeletions.drafts`, set by
`finalizeEntry` / `cancelDraftEntry`) _before_ the request that sets
`removedAt`, so an auto-save PATCH still in flight loses the race to
that cascade and 410s against the device's _own_ draft. The local
tombstone is the disambiguator: present → our own in-flight
finalize/discard owns the form close + entry insertion, so the
auto-save path and the poll-deletion-close path both stay silent;
absent → a genuine peer removed it, so the client drops the draft
locally and surfaces "another device already saved / discarded this
entry." Without this guard the device's own finalize echoes back as a
spurious form-wipe.

### Changes endpoint

`GET /api/submissions/{id}/changes?since=<iso>` returns only the
entries, drafts, and submission-scope attachments that changed
since the timestamp, plus any deletions by id. This is the
long-term polling target because the payload shrinks to "what's
new" instead of the whole submission.

Response shape:

```json
{
  "now": "2026-04-17T14:32:10.123Z",
  "entries":     { "upserted": [ ... ], "deleted": [42, 57] },
  "drafts":      { "upserted": [ ... ], "deleted": [12] },
  "attachments": { "upserted": [ ... ], "deleted": [] }
}
```

Entry- and draft-scope attachments ride nested inside their parent
(the parent's `updatedAt` bumps on attachment write, so the parent
shows up as upserted with the new attachment list). Only
submission-scope attachments surface in the top-level
`attachments` channel.

The client passes back `now` as the next `since` on the following
poll, creating a sliding window. The **initial** `since` is the
server render timestamp — captured in the page server component
**before** its data queries run and threaded to the editor as a prop
(`initialChangesSince`), not a client-clock value read at mount. Two
reasons: (1) the endpoint compares `since` against server-clock
`updatedAt`/`removedAt`, so a client clock running ahead under skew
would skip the SSR→mount window and the cursor — which only advances —
would never re-fetch it; (2) capturing before the queries makes the
cursor a lower bound on every loaded row, so a peer write landing
between a query and render is re-fetched on the first poll (deduped by
id) rather than lost. Same "snapshot now before the queries" rule the
endpoint itself follows.

Ship the full-snapshot fallback (`GET /api/submissions/{id}`) first
if the delta endpoint takes longer to build — polling behavior is
identical either way, just a larger payload.

## Client-side behavior

### Polling loop

- **Interval**: 10 seconds. Single interval per mounted submission
  editor; no per-entry polling.
- **Endpoint**: `GET /api/submissions/{id}/changes?since=<iso>`
  (preferred) or `GET /api/submissions/{id}` (full snapshot fallback
  while the delta endpoint is still being built).
- **In-place merge**: the fetch result is merged into the editor's
  React state directly. There is no `router.refresh()`, no
  `window.location.reload()`, no full page reload. New entries and
  drafts appear in the list via state update; the editor keeps its
  current scroll position, open modals, and local form state.
- **Pause conditions**:
  - `document.visibilityState !== "visible"` (tab hidden, PWA
    backgrounded)
  - `!navigator.onLine`
  - Form has a pending auto-save in flight (avoid racing our own
    write)
- **Resume**: visibility change → visible triggers an immediate
  refetch before returning to the 10s cadence.

### Merge rules

Divergence detection is row-level via `updatedAt` (the server bumps
this on every write). Field-level comparison would catch the same
cases at finer granularity, but we already have field-level locking
on the save path — divergence on a record the user is editing
surfaces as a 409 the next time they save, which routes through the
conflict modal. The poll loop itself just decides whether to merge
local-vs-server.

1. **Entries list**
   - New entries (id not in local) → append in server sort order
     and emit the additive-change cues (row glow, tab badge,
     visibility-change toast — see § "UX surfacing for adds").
   - Existing entries whose server `updatedAt` advanced → if the
     entry is NOT currently open for edit, replace local wholesale.
     If the entry IS open in the edit form, the local copy is
     preserved unconditionally; the conflict modal triggers later
     via the 409 path on save.
   - Entries missing server-side (deleted by another device) →
     remove locally. (No toast yet; deletes are rare in practice.)

2. **Drafts list**
   - Same merge as entries, keyed by `draftId`.
   - **Held-always**: while a draft is open in the form, the local
     `draft.data` blob is preserved unconditionally — peer-device
     edits do not absorb into the held draft, and the form's React
     key is stable per-`draftId` (no `updatedAt` in the key) so the
     form's internal state survives the entire edit session.
     - **Why not "held-only-when-dirty" with an `updatedAt`-keyed
       remount?** Every successful local save bumps the server's
       `updatedAt`. The next poll then absorbs that bump → the
       `updatedAt`-keyed key flips → the form remounts and wipes any
       keystrokes typed between save-confirm and poll-absorb. The
       always-held + stable-key design pays a known cost (peer changes
       to a held draft are invisible until close + reopen) to avoid
       this wipe regression.
     - **Baseline behavior**: the per-draft optimistic-locking
       `from` baseline is ALSO frozen while held. Refreshing it
       mid-edit would let the operator silently overwrite a peer's
       same-field write (their `from` would match the peer's value,
       server accepts, peer's edit lost) — that violates Principle 4
       ("Same-field conflicts block, don't clobber"). Frozen baseline
       means peer-overlap surfaces as a 409 + conflict modal, which
       is the spec-intended path.
     - **Same-field divergence detection** happens at save-time via
       the 409 / conflict-modal path, not proactively via poll
       inspection. Trade-off: the operator may type for a while
       against stale assumptions before discovering the conflict at
       save. Proactive detection would require watching the held
       draft's server `updatedAt` and triggering the modal mid-edit;
       deferred until UX demands it.

3. **Attachments (submission + entry)**
   - Additive merge. Never remove attachments from local state just
     because they're missing server-side; that's handled by explicit
     delete flows.

### Conflict modal

When a merge or 409 detects a concurrent edit on a record the user
is actively editing, a blocking modal covers the form. The diff is
the centerpiece — per-field rows, framed as "which one wins?":

```text
┌─────────────────────────────────────────────────────────────────┐
│  ⚠  Another device edited this entry 3 seconds ago              │
│  ──────────────────────────────────────────────────────────     │
│                                                                 │
│  distance                                                       │
│      ( ) Theirs:  45                                            │
│      (•) Mine:    42                                            │
│                                                                 │
│  notes                                                          │
│      (•) Theirs:  "cleared mainline — 40ft blockage"            │
│      ( ) Mine:    "clean run"                                   │
│                                                                 │
│  ──────────────────────────────────────────────────────────     │
│  [Take all theirs]  [Keep all mine]           [Save selection]  │
└─────────────────────────────────────────────────────────────────┘
```

Rules:

- Every conflicting field is shown. No collapse, no "show more."
- Each field has a radio pair (Theirs / Mine). Default selection per
  field: **Mine** — the operator is the active editor and their
  attention is on their own work, so the default assumption is they
  want to keep what they just typed.
- Quick-actions in the footer: **Take all theirs** / **Keep all
  mine** flip every radio at once.
- **Save selection** applies the chosen value per field, sends the
  merged patch, closes the modal.
- Non-conflicting fields the operator has edited locally are
  preserved — they're not part of the modal because there's nothing
  to pick.

No dismiss button, no backdrop-click close, no Esc. The Save button
is the only way out; a hard page refresh is always the escape
hatch. Once the user picks, the modal closes and polling resumes.

### 409 handling

When a PATCH returns 409:

- Response lists the specific conflicting fields (`clientFrom` vs
  `serverNow`) and includes the full server-current row.
- Client shows the conflict modal with one row per conflicting
  field, defaulting every radio to **Mine**.
- "Save selection" re-sends the patch with each field's `from`
  swapped to the server's current value and `to` set to whichever
  side the operator picked. Guaranteed to succeed since all `from`s
  now match.
- Auto-save pauses until the user saves the modal selection.

### Visibility-change refresh

On `visibilitychange` to visible, fire one immediate poll so the
operator sees fresh state the moment they return from another app.
This is separate from (and non-blocking for) the 10s interval.

### Indicator

Small dot in the submission header (the `LiveDot` component). Tooltip
is the same generic phrase per state — the underlying error message
(if any) lives on the `transportErrored` action for telemetry hooks
but doesn't surface to the operator.

- **Green (live)**: SSE stream connected; deltas land immediately.
  Tooltip: "Live — connected to realtime."
- **Yellow (polling)**: SSE down, 10s polling fallback covering. See
  [`../platform/realtime.md`](../platform/realtime.md) for the
  transport contract. Tooltip: "Realtime down — polling every 10s."
- **Amber (paused)**: tab hidden or offline. Tooltip: "Sync paused
  (tab hidden or offline)."
- **Red (error)**: last `/changes` fetch failed; the next fetch
  (polling tick or SSE-triggered) clears the state. Tooltip: "Sync
  failed — will retry."

## UX surfacing for adds

Additive changes from another device appear without modal prompt, but
with a gentle visual cue so the operator knows their list shifted:

- New entry rows animate in with a brief highlight.
- Badge on the entries tab shows count of new-since-last-view while
  the tab is not active.
- Toast on the first poll after a visibility change that surfaced
  new data: "2 new entries added by another device."

## What's out of scope

- **Real-time push.** Now in scope and specified separately — see
  [`docs/platform/realtime.md`](../platform/realtime.md). The write
  contract on this page (field-level optimistic locking, conflict
  modal) is unchanged; SSE only swaps the read transport.
- **Field-level CRDT merging.** We're choosing last-write-wins +
  explicit 409 resolution. Same-field concurrent edits are rare; the
  friction of a conflict modal is acceptable.
- **Presence indicators** ("X is editing this"). Nice to have, not
  required. Would need a separate presence table or in-memory pubsub.
- **Locking/checkout** on drafts or entries. Explicitly rejected —
  operators work in parallel by design.

## Migration

Incremental rollout against existing endpoints:

1. Polling loop + silent background merge in the submission editor
   (no server changes). Biggest single UX win; solves "coworker
   added an entry and I didn't know."
2. Switch draft PATCH to the `patches` shape on the server. Client
   auto-save sends per-field baselines. Wire the conflict modal for
   409s on drafts.
3. Same treatment on submission PATCH (notes / workDate / projectId /
   truckId).
4. Same treatment on entry PATCH. Taps/branches stay wholesale-
   replace.
5. Draft-finalize 410 Gone, live-status indicator, toast surfacing
   for additive changes from other devices.

## Client patch construction

`buildPatches(current, next)` walks the typed form state, emitting
`<bucket>.<field>` keys for changed leaves. A changed address is
emitted as the `<child>.propertyId` leaf (the form already holds the
resolved id). Tap arrays are emitted wholesale when any tap changes.

The conflict modal renders by nested path — the operator sees
"Distance" and "Address" as human labels; the wire path
(`lateralInspection.distance`) is for the server only.

## Open questions

- **Offline edits.** If navigator goes offline mid-edit, auto-save
  stops. On reconnect, the server's `updatedAt` may have moved. The
  reconnect path should run the same conflict-modal flow as a
  poll-detected conflict — treat the first post-reconnect write
  attempt as the trigger. Exact UX will shake out during
  implementation.
