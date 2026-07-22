---
implementedBy:
  - src/lib/submissions/editor-store/
  - src/app/(dashboard)/submissions/[id]/use-change-stream.ts
  - src/app/(dashboard)/submissions/[id]/use-draft-entry-form.ts
stability: mixed
---

# Submission editor state

> **Status: mixed — this reads as a forward-looking design, but the core has
> shipped.** The Zustand store + pure reducer (`src/lib/submissions/editor-store/`)
> and the SSE-primary change-stream transport are **built and in use** — they
> are not "target shape" or open questions. The literal action/state field lists
> below have drifted from `editor-store/types.ts` (e.g. `addingType` not
> `addingTypeId`; `deletionPending`/`deletionSettled`/`addingFormBumped` exist;
> `headerEdited`/`deletedSinceLastPoll` don't), and the `addingFormVersion` "open
> question" is resolved in code. Full reconciliation is pending.

How the submission editor's React state is owned, mutated, and kept
in sync with the server. Companion to
[`multi-device-editing.md`](multi-device-editing.md) (which owns the
wire-level merge contract) and [`entry-form.md`](entry-form.md)
(which owns the per-entry form state shape). This spec owns the
client-side architecture that ties them together.

## Principles

1. **One source of truth.** Submission state lives in a single
   Zustand store with a reducer-shaped dispatch. Components don't
   keep their own mirrors; they read from the store via selectors
   and mutate via dispatched actions.
2. **Store is the only mutation surface.** Optimistic UI updates,
   poll-merge results, and upload completions all dispatch the same
   actions. There's no "the edit-form updates its livePhotos AND the
   parent's drafts AND..." path — there's `dispatch({ type: "attachment-uploaded", ... })`.
3. **The reducer encodes the merge invariants.** Held-draft
   preservation, cancellation tracking, optimistic-deletion ordering
   are all reducer logic, not refs scattered across closures.
4. **Sync and form-lifecycle are hooks, not inline closures.**
   Each is testable independently of the editor component.
5. **Transport is interchangeable.** The reducer accepts the same
   `changesMerged` action whether the trigger was a polling timer, an
   SSE-notification-triggered fetch, or a visibility-change refetch
   — the data always comes from the same `/changes` endpoint.
   Components don't know or care which trigger produced an update;
   switching transports is a change in one hook, not a change in any
   consumer.

## Target shape

### Store

Built on [Zustand](https://github.com/pmndrs/zustand) (v5+). Each
mounted submission editor creates its own store via
`createSubmissionStore(initialState)`, which returns a hook
`useSubmissionStore` and a vanilla `getState` / `subscribe` API for
the sync hook below. No `<Provider>` wrap — Zustand binds via the
hook's closure, so every consumer in the tree sees the same store
without a context boundary.

State held under `state.*`; mutations go through a single
`dispatch(action)` method that runs through a pure reducer:

```ts
const createSubmissionStore = (initial: SubmissionState) =>
  create<Store>((set) => ({
    ...initial,
    dispatch: (action: SubmissionAction) =>
      set((state) => reducer(state, action)),
  }));
```

`reducer(state, action): SubmissionState` is a plain `switch` on
`action.type` — pure, unit-testable in isolation, no React or
Zustand imports. The Zustand wrapper exists for the subscription
machinery (selector-based re-renders, `subscribe` for the sync
hook); the logic is in the reducer.

State shape:

```ts
interface SubmissionState {
  // Server-mirrored data — single owner.
  entries: LoadedEntry[];
  drafts: DraftEntry[];
  attachments: SubmissionAttachment[]; // submission-scope only

  // Active edit session.
  step: "entries" | "attachments" | "history";
  editingEntryId: number | null;
  draftEntryId: number | null;
  addingTypeId: number | null;
  addingInitial: EntryFormState | null;
  addingFormVersion: number;

  // Transport. `live` = SSE connected; `polling` = SSE down, 10s
  // fallback active; `paused` = tab hidden / offline; `error` = last
  // fetch failed. See docs/platform/realtime.md "Client side / Indicator".
  transportStatus: "live" | "polling" | "paused" | "error";
  lastChangesSince: string; // ISO; passed back as `since` on next fetch

  // Activity surfacing (per multi-device-editing.md "UX surfacing for adds").
  recentlyArrivedEntryIds: Set<number>;
  seenEntryIds: Set<number>;
  arrivalToast: number | null;

  // Cross-cut.
  activeConflict: ActiveConflict | null;
  error: string | null;
}
```

### Actions

Discriminated union — every mutation in the editor surface is one of
these. The reducer is the only place that interprets them.

```ts
type SubmissionAction =
  // Every change-stream fetch produces this. Same action whether
  // the trigger was an SSE delta event or the 10s polling fallback;
  // the `transport` discriminator drives the indicator.
  | {
      type: "changesMerged";
      entries: { upserted: LoadedEntry[]; deleted: number[] };
      drafts: { upserted: DraftEntry[]; deleted: number[] };
      attachments: { upserted: SubmissionAttachment[]; deleted: number[] };
      now: string;                              // ISO; becomes the next `since`
      transport: "live" | "polling";            // drives transportStatus
      surfaceArrivalToast?: boolean;            // visibility-refetch only
      markArrivalsAsSeen?: boolean;             // operator is already on the entries tab
    }
  | { type: "transportPaused" }
  | { type: "transportErrored"; message: string }

  // Entry lifecycle.
  | { type: "entryEdited"; entry: LoadedEntry }
  | { type: "entryDeleted"; entryId: number }
  | { type: "entryEditOpened"; entryId: number }
  | { type: "entryEditClosed" }

  // Draft lifecycle.
  | { type: "draftCreated"; draft: DraftEntry }
  | { type: "draftPatched"; draftId: number; data: EntryFormState }
  | { type: "draftFinalized"; draftId: number; entry: LoadedEntry }
  | { type: "draftDiscarded"; draftId: number }
  | { type: "draftEditOpened"; draftId: number }
  | { type: "draftEditClosed" }

  // Attachment lifecycle. Single write path for uploads + deletes
  // regardless of scope (submission / draft / entry).
  | { type: "attachmentUploaded"; attachment: AnyAttachment }
  | { type: "attachmentDeleted"; attachmentId: number }

  // Header (date, project, truck, operator).
  | { type: "headerEdited"; patches: Partial<SubmissionHeader> }

  // Conflict modal.
  | { type: "conflictRaised"; conflict: ActiveConflict }
  | { type: "conflictResolved" }

  // Error banner.
  | { type: "errorSet"; message: string | null };
```

### Selectors

Components consume state via selectors, not by destructuring the
whole store. Selectors live next to the reducer.

```ts
selectAttachmentsForScope(state, scope, scopeId): AnyAttachment[]
  // Returns submission-scope attachments when scope === "submission",
  // draft attachments when scope === "draft", entry attachments
  // when scope === "entry". Single derivation, used by every consumer.

selectActiveDraft(state): DraftEntry | null
selectEditableEntry(state): LoadedEntry | null
selectHeldRecordId(state): { kind: "entry" | "draft", id: number } | null
selectIsDraftDirty(state, draftId): boolean
selectVisibleAttachmentCount(state, categoryCode): number
```

### Hook surface

Three composing hooks plus the store factory:

1. **`createSubmissionStore(initial)`** — factory that returns a
   bound `useSubmissionStore` hook + the Zustand vanilla `getState`
   / `subscribe` handles. Called once in the top-level
   `SubmissionEditor` component; the resulting hook + handles are
   passed down via plain props (or a thin context if convenient).
   Each mounted editor instance gets its own store — two open
   submission tabs don't share state.
2. **`useChangeStream({ submissionId, dispatch, getState })`** —
   the transport layer. Visibility-aware. Opens an `EventSource` on
   `/api/realtime/submissions/{id}` for `{ kind: "delta" }`
   notifications; each notification triggers an immediate
   `GET /api/submissions/{id}/changes?since=<lastChangesSince>` for
   the authoritative delta. A 10s polling timer runs alongside as
   the fallback when the stream is unavailable (disconnect, prolonged
   offline, etc.). Both triggers dispatch the same `changesMerged`
   action shape. Reads `getState()` for the held-record id to pass to
   the merge. No shadow refs. See § "Transport" below.
3. **`useDraftEntryForm({ useStore, draftId })`** — debounced
   auto-save, baseline tracking, finalize/discard handlers. Owns
   the `draftBaselineRef` and `pendingDraftSaveRef` that today live
   in `submission-editor`. Surfaces a clean
   `{ patch, finalize, discard, savePending, conflict }` API to
   `entry-form`.

Children consume via thin hooks that wrap a Zustand selector:

```ts
const useSubmissionAttachments = ({ scope, scopeId }) => {
  const attachments = useSubmissionStore((s) =>
    selectAttachmentsForScope(s, scope, scopeId),
  );
  const dispatch = useSubmissionStore((s) => s.dispatch);
  return { attachments, deleteAttachment: (id) => dispatch({ ... }) };
};
```

Zustand's selector pattern means `EntryAttachments` for draft 3 only
re-renders when `selectAttachmentsForScope(state, "draft", 3)`
returns a new value — unrelated state changes (other drafts,
editing focus, header edits, polling status) don't trigger renders
in this consumer. With `useReducer + context` every consumer would
re-render on every dispatch unless manually memoized; on
Pixel-class hardware that's a real cost during a busy upload
session.

`useSubmissionAttachments` reads from store via selector, returns
attachments for that scope, and provides handlers that dispatch
`attachmentDeleted` after a successful server call. The same hook
also subscribes to upload-queue completion events and dispatches
`attachmentUploaded` — replacing today's `useUploadStatusForScope`

+ `handleScopedComplete` + `setPhotos((prev) => [...prev, photo])`
chain with a single dispatch.

## Invariants the reducer enforces

These are the rules the editor today enforces implicitly across many
closures. The reducer makes them explicit. Every one of these is a
test target.

1. **Attachment identity is the row id.** No two attachments with the
   same id can coexist in `state.attachments` (or any draft's
   attachments, or any entry's attachments). Dedupe is enforced in
   the `attachmentUploaded` reducer branch, not at every consumer.

2. **Held records are protected from poll merges.** When
   `state.draftEntryId === D`, a `changesMerged` action with the draft
   D in `drafts.upserted` does NOT replace `drafts[D]`'s `data`
   blob. Same for `editingEntryId === E` and entries.
   Multi-device-editing.md § "Held-only-when-dirty" governs the
   exception (idle held draft → merge through, remount via key).

3. **Local mutations precede poll merges.** When the user deletes
   attachment A (dispatch `attachmentDeleted`), the row is removed
   from `state.attachments` immediately. A `changesMerged` action that
   carries A in its `upserted` list (because the snapshot was taken
   before the DELETE committed server-side) does NOT re-add it.
   The reducer maintains a `deletedSinceLastPoll` set internally
   that filters incoming upserts pre-merge — replacing today's
   `cancelledDraftIds` / `cancelledEntryIds` ref-tracking. The set
   clears when the next `changesMerged` action's snapshot timestamp is
   newer than each entry's deletion time.

4. **Upload completion writes one row, not many.** A single
   `attachmentUploaded` action populates `state.attachments` (or
   the draft/entry's attachments). Consumers that render the
   attachment derive it from the store; no consumer re-adds it.

5. **Conflict modal is exclusive.** When `state.activeConflict !==
   null`, no other actions that mutate the conflicted record are
   accepted. The reducer either no-ops them or queues them until
   `conflictResolved` fires.

6. **Optimistic deletions are durable across remounts.** The
   `deletedSinceLastPoll` set is in the store, not in the
   submission-editor's component closure — so a child component
   unmount + remount doesn't lose the cancellation marker.

## Transport

The reducer's `changesMerged` action accepts the *same shape* regardless
of how it was produced:

```ts
{
  entries:     { upserted: LoadedEntry[],    deleted: number[] }
  drafts:      { upserted: DraftEntry[],     deleted: number[] }
  attachments: { upserted: AnyAttachment[],  deleted: number[] }
}
```

`GET /api/submissions/{id}/changes?since=<iso>` is the single data
source for that shape. What varies is what triggers the fetch:

### 1. SSE notification — primary trigger

A Next route handler at
[`src/app/api/realtime/submissions/[id]/route.ts`](../../src/app/api/realtime/submissions/[id]/route.ts)
opens a `text/event-stream` response, authenticates via the standard
`getApiContext` + `canAccessOwn` path, and registers the SSE writer
in an in-process subscriber registry. Every mutating route handler
in the app that touches this submission's tree (entries, drafts,
attachments) calls `notifySubmissionChange(submissionId)` after the
DB write commits, which broadcasts `{ kind: "delta" }` to all
subscribers on that submission.

The broadcast carries **no payload** beyond the marker — it's a
"something changed, fetch sooner" notification. The client's
`useChangeStream` hook (`new EventSource(...)` on the same URL)
receives it and fires an immediate
`GET /changes?since=<lastSince>` for the authoritative data, then
dispatches `changesMerged` with the response. The SSE path and the
polling path share the same endpoint and the same wire shape;
SSE just compresses the latency from "next polling interval"
to "round trip."

Heartbeat: 30s `:ping` comment line from the server. EventSource
ignores comments; the browser detects dead conns via the standard
EventSource lifecycle and auto-reconnects without app-level retry
logic.

See [`../platform/realtime.md`](../platform/realtime.md) for the
broadcast registry, the SSE route handler, and the broadcast call-
sites list. The full SSE-vs-polling rationale lives there.

### 2. Delta polling — fallback trigger (HTTP GET)

The same `GET /api/submissions/{id}/changes?since=<iso>` endpoint,
just triggered by a timer instead of an SSE notification.
Server-side shape uses a mixed delete model:

+ `Attachment.deletedAt` and `DraftEntry.removedAt` are nullable
  timestamps — DELETE handlers set them; reads filter `... IS NULL`.
  These models still soft-delete because (1) the on-disk file
  retention janitor needs the timestamp to know what to sweep, and
  (2) drafts use `removedAt` to unify finalize-vs-discard with the
  `finalizedAsEntryId` tombstone column for the 410 Gone response.
+ `SubmissionEntry` is hard-delete. The DELETE handler wraps
  `recordEvent({ action: submission_entry_deleted, payload: { before } })`
  + `tx.submissionEntry.delete()` in one transaction. The Event
  row's `payload.before` snapshot is the only surviving record —
  Event has no FK back to SubmissionEntry, so the audit row stays
  after the entry is gone.
+ `upserted`: rows where `updatedAt > since` (entries via typed-
  child fan-out, drafts directly) or `createdAt > since`
  (submission-scope attachments — append-only). Entry- and
  draft-scope attachment changes ride nested in their parent (the
  parent's `updatedAt` bumps on attachment write/soft-delete).
+ `deleted`: for entries, ids come from `Event.findMany` filtered
  by `(action = submission_entry_deleted, recordedAt > since,
  payload.before.entry.submissionId = <id>)`. For attachments and drafts,
  ids come from the respective `deletedAt > since` / `removedAt > since`
  queries.
+ The response carries `now` (snapshot at the start of the queries);
  the client passes it back as `since` on the next request. Single
  cursor for both upsert + delete reads avoids races where a row
  changed between the two queries and the client lands on a `now`
  that misses it.

Used when:

+ The SSE stream failed to open or has dropped and EventSource
  hasn't yet auto-reconnected.
+ Visibility just turned visible — fire one immediate delta GET
  before relying on the SSE-triggered cadence, so the operator sees
  the freshest state the moment they return.
+ iOS Safari PWA backgrounding scenarios (recovery on foreground is
  documented in [`../platform/realtime.md`](../platform/realtime.md) § "PWA backgrounded").

Polling cadence is 10s, identical to today.

### 3. Snapshot — bootstrap + emergency fallback

`GET /api/submissions/{id}` (today's endpoint) returns the full
submission. Used to seed the store on initial mount (already
happens via SSR). Could also serve as a last-resort fallback if
both the SSE stream and delta polling fail consistently — the
client diffs the snapshot against the store's current state to
produce the `changesMerged` shape, same logic as today's editor uses.

### Why all three

+ SSE on the happy path: instant peer changes, lower server load
  than constant polling, and minimal race surface — the broadcast
  fires from `notifySubmissionChange()` AFTER the DB commit, so the
  client's triggered fetch sees the change.
+ Delta polling preserves correctness when the SSE stream isn't
  available.
+ Snapshot is the always-works escape hatch.

The `deletedSinceLastPoll` reducer set becomes defensive scaffolding
under SSE-triggered fetches — the notification fires post-commit
and the client's fetch sees the deletion, so the set shouldn't
fire. Under delta polling it earns its keep on the brief window
between local DELETE commit and the next polling GET. Under
snapshot fallback it's load-bearing.

### Deployment notes

+ **SSE route handler.** Plain Next route handler at
  `/api/realtime/submissions/[id]/route.ts` — no HTTP upgrade, no
  custom server hook. Authentication runs through the same
  `getApiContext` path as every other API route. See
  [`../platform/realtime.md`](../platform/realtime.md) § "Server
  side" for the full auth flow.
+ **Reverse proxy.** The Apache snippet shipped by the RPM
  (`apache-snippet.conf`) bumps `ProxyTimeout` to 3600s so
  Apache's default 60s idle-cut doesn't sever the long-lived SSE
  stream. No `Upgrade` rewrite, no `mod_proxy_wstunnel` —
  mod_proxy_http carries the stream as HTTP/1.1 chunked transfer.
+ **`RuntimeMaxSec` on systemd.** The Next.js custom-server unit
  shouldn't be killing the process on long-lived connections; SSE
  streams stay open for the lifetime of the editor tab. No change
  needed unless an aggressive timeout is in place.

## Out of scope

+ **WebSocket as the transport.** An earlier implementation ran on
  WebSocket; it was migrated to SSE because the channel is purely
  server → client and EventSource's native reconnect across PWA
  backgrounding + cellular ↔ Wi-Fi transitions removed a class of
  hand-rolled lifecycle code. See
  [`../platform/realtime.md`](../platform/realtime.md) § "Why SSE"
  for the full trade-off table. Re-introducing WS would require a
  concrete bidirectional use case to justify the WS-proxy
  complexity, the custom-reconnect surface, and the iOS lifecycle
  pain — none are queued.
+ **Cross-tab coordination via BroadcastChannel.** Each tab keeps
  its own store; uploads use the existing `pipetree-uploads`
  BroadcastChannel for completion races, not for state sync.
+ **Field-level CRDT merging.** Same-field conflicts go through the
  conflict modal per multi-device-editing.md § "Same-field conflicts
  block, don't clobber."
+ **Presence indicators.** Out of scope today, would need a presence
  table or in-memory pubsub.
+ **Persisting the store across page loads.** SSR seeds it; full
  reload re-seeds from server. No localStorage mirror.

## Open questions

+ **Where does `addingFormVersion` belong?** Today it's a counter
  bumped to force-remount EntryForm when the operator picks a
  different entry type. In the new shape, the React `key` on
  EntryForm could be derived from
  `${draftEntryId}-${addingTypeId}-${addingFormVersion}` directly,
  so the counter stays. But it's a fingerprint of "what was the
  user picking when this form mounted" — a cleaner shape might be
  to key on `(draftEntryId ?? "new")-${addingTypeId}` and let the
  picker dispatch a `draftEditClosed` between picks. To shake out
  during step 5.
