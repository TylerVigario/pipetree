---
implementedBy:
  - src/lib/uploads/
  - src/app/api/attachments/init/route.ts
  - src/app/api/attachments/sessions/[uploadId]/
  - src/app/api/attachments/route.ts
  - src/lib/attachments/save-attachment.ts
  - src/app/upload-resume.tsx
  - src/app/sw.ts
  - src/lib/schemas/upload-init.ts
stability: current
---

# Resumable uploads

Goal: an operator who starts a photo upload and then locks the phone, switches to Messages, or walks out of LTE coverage comes back to a finished upload — never a failure dialog. Two failure modes today: iOS suspends the JS context within seconds of the PWA being backgrounded, and any single-shot XHR mid-flight at that moment dies. A 5 MB photo on flaky LTE is the common case.

This spec replaces single-shot `POST .../attachments` with a resumable chunk protocol + a persisted client queue. Photos land regardless of how aggressively the OS swaps the PWA out of memory.

Companion to [`attachments.md`](attachments.md) (categories, scopes, sidecar metadata, MIME validation) and [`../entry/photo-capture.md`](../entry/photo-capture.md) (capture metadata fields). Those specs continue to own their concerns; this one owns the wire-level chunking and the client-side queue.

## Platform reality

- **iOS Safari (incl. installed PWAs)** — no Background Fetch, no Background Sync, ~30 s of grace after backgrounding before suspension. A "true" background upload is not deliverable. Resilience-via-resume is.
- **Android Chrome** — Background Fetch + Background Sync available. The browser can carry an upload through app-switching, screen-lock, even short network drops, independent of the page.
- **Both** — service worker can run while the page is alive and gets ~30 s of grace for in-flight `fetch()` after page close. Useful for finishing the chunk in flight, not for the whole upload.

The design has to land on iOS too, so the **default path is the resumable chunk loop running from the page**. Background Fetch on Android is a capability-detected upgrade that hands the queue to the browser when available.

## Wire protocol

### Endpoints

```text
POST    /api/attachments/init            → { uploadId, chunkSize, expiresAt }
PUT     /api/attachments/sessions/{uploadId}/{n}  → 204 (idempotent on chunk index n)
GET     /api/attachments/sessions/{uploadId}      → { receivedChunks: number[], totalChunks, expiresAt }
POST    /api/attachments/sessions/{uploadId}/complete → 201 Attachment + sidecar
DELETE  /api/attachments/sessions/{uploadId}      → 204 (cancel; GC chunks)
```

The chunked path is the only upload path — there is no single-shot `POST .../attachments` alternative. A one-chunk session uses the same `init` → `PUT 0` → `complete` flow.

### Init

```text
POST /api/attachments/init
Content-Type: application/json

{
  "scope":         "submission" | "entry" | "draft",
  "submissionId":  number,
  "scopeId":       number,                       // entryId or draftId; null for submission scope
  "category":      AttachmentCategory,           // enum value (see enum-metadata.ts)
  "caption":       string | null,
  "fileName":      string,
  "fileSize":      number,                       // bytes; for total-chunks math + size sanity
  "fileType":      string,                       // MIME, validated against the category
  "totalChunks":   number,                       // = ceil(fileSize / chunkSize)
  "chunkSize":     number,                       // client tells server its choice; server caps it
  "image":         { capturedAt, captureSource, latitude, longitude, ... } | null
}
```

Server:

1. Auth + scope checks (same as legacy attachment POST).
2. MIME validation against the category's allowed file types.
3. Reserves a staging directory: `submissions/{submissionId}/.uploads/{uploadId}/`. `uploadId` is a server-assigned UUID.
4. Persists an `UploadSession` row (see schema below) with the metadata.
5. Returns `{ uploadId, chunkSize, expiresAt }`. Server may downgrade `chunkSize` below the client's request (for example, to enforce a hard max). The client uses the server's value.

### Chunk PUT

```text
PUT /api/attachments/sessions/{uploadId}/{n}
Content-Type: application/octet-stream
Content-Length: <chunk bytes>

<raw chunk bytes>
```

- `n` is 0-indexed.
- Final chunk may be smaller than `chunkSize`.
- Idempotent: PUTting the same `n` twice is a no-op (or overwrite — both safe). Lets the client re-send a chunk after a timeout without coordinating with the server.
- Server writes to `…/.uploads/{uploadId}/chunk-{n}` and updates `UploadSession.receivedMask`.
- 409 if the scope target was soft-deleted between `/init` and this PUT — entry's `deletedAt` or draft's `removedAt` set since session creation. Liveness is rechecked on every chunk PUT (and at `/complete`) so an upload that started before a tombstone landing doesn't end up with an `Attachment` row pointing at a removed parent.
- 410 if `uploadId` expired or was DELETEd.
- 413 if `Content-Length` exceeds the session's negotiated `chunkSize` (final-chunk allowance applied), checked **before** buffering the body. Without this, a malicious client shipping a 1GB chunk against a 1MB session would memory-allocate the full body before the size check could fire.
- 413 also if cumulative bytes would exceed `proxyClientMaxBodySize`. Server enforces using the announced `fileSize`, not running totals.

### Resume probe

```text
GET /api/attachments/sessions/{uploadId}
→ 200 { receivedChunks: [0, 1, 2, 4], totalChunks: 8, chunkSize, expiresAt }
→ 404 if no session exists
→ 409 if expired
→ 410 if the scope target was soft-deleted/finalized since /init
```

Client uses this on app resume to skip already-uploaded chunks. The set is the source of truth — the client's local "what I sent" record is hint-only.

The 410 case exists because the chunk PUT and /complete routes both run `verifyScopeTargetAlive` before each write — without the same check on the probe, a client reattaching to an in-flight Background Fetch registration whose underlying entry/draft was removed between sessions would let BG Fetch resume against a dead target, every chunk PUT would 4xx, and BG Fetch would treat it as `bad-status` (unrecoverable). The probe-side 410 lets the client abort the stale registration and re-init cleanly.

### Complete

```text
POST /api/attachments/sessions/{uploadId}/complete

→ 201 Attachment
→ 409 if any chunk is missing (body lists which)
→ 409 if scope target was soft-deleted since /init (same recheck as chunk PUT)
→ 410 if expired OR a concurrent /complete already won the finalization lock
```

Server:

1. Verifies `receivedMask` is full.
2. Concatenates `chunk-0` … `chunk-{n-1}` into a single in-memory Blob, validates total size matches `UploadSession.fileSize`.
3. **Atomically deletes the `UploadSession` row as a finalization lock** (`prisma.uploadSession.deleteMany({ where: { uploadId } })`). Winner sees `count: 1` and proceeds; loser sees `count: 0` and returns 410. Without this lock, the page and SW both race `/complete` on Android Chromium and both `saveAttachment` runs win — two duplicate `Attachment` rows, two duplicate disk blobs.
4. Runs the existing image processing pipeline: HEIC normalization → variant generation (`_opt`, `_thumb`).
5. Inserts `Attachment` + per-kind sidecar (`ImageMetadata` / `PdfMetadata` / `VideoMetadata` per file kind) in one transaction.
6. Removes the staging dir from disk (the session row was already deleted in step 3).
7. Returns the `Attachment` record.

The lock-first ordering matters: chunks are read into memory at step 2, so step 3's row delete doesn't strand the data we need. Step 6's disk cleanup is post-success, after the `Attachment` is on disk and DB-tracked.

### Cancel + GC

`DELETE /api/attachments/sessions/{uploadId}` removes staging chunks + the `UploadSession` row. Clients call this when the operator discards a draft mid-upload, or when the queue gives up on a permanently-failing item.

A scheduled job sweeps `UploadSession` rows where `expiresAt < now` (default 24 h) and deletes their staging dirs. Stale sessions accumulate when an operator's device is lost mid-upload; without GC, disk fills.

**Abandonment counter.** Every session in the sweep query at expiry is by definition abandoned — completed sessions are deleted by `/complete`'s finalization lock, cancelled ones by `DELETE /uploads/{id}`. Each one is captured to Sentry as `upload.abandoned` before teardown, with `scope` + bucketed completion percentage as tags and per-session detail (uploadId, scopeId, received chunks, totalChunks, fileSize, ageHours) as extras. This is the load-bearing crash counter: server-side, no dependency on the operator ever returning to the PWA. 24 h delay is acceptable for trend visibility; real-time alerting was never the goal.

### Storage layout

```text
submissions/{submissionId}/.uploads/{uploadId}/
  ├── chunk-0
  ├── chunk-1
  └── ...
```

Co-locating with the submission's subtree means a `rm -rf submissions/{id}/` still cleans up correctly (matches the [`attachments.md`](attachments.md) invariant). The leading dot keeps staging out of any `ls`-style category enumeration.

## Schema additions

```prisma
model UploadSession {
  id              Int      @id @default(autoincrement())
  uploadId        String   @unique          // UUID exposed to the client
  submissionId    Int                       // ownership root for auth + sweep
  scope           String                    // "submission" | "entry" | "draft"
  scopeId         Int?                      // entryId or draftId
  category        AttachmentCategory        // Postgres enum (see enum-metadata.ts)
  caption         String?
  fileName        String
  fileSize        Int
  fileType        String                    // MIME
  chunkSize       Int
  totalChunks     Int
  receivedMask    Bytes                     // bitmask, 1 bit per chunk; LSB = chunk 0
  imageMetadata   Json?                     // collectCaptureMetadata() output
  userId          Int                       // creator; auth check on every chunk PUT
  createdAt       DateTime @default(now())
  expiresAt       DateTime
  submission      Submission @relation(fields: [submissionId], references: [id], onDelete: Cascade)
}
```

`receivedMask` as a bitmask keeps the row tiny even for a 100-chunk file. Reads decode to the `receivedChunks: number[]` shape for the client.

## Client side

### Queue (IndexedDB)

One store, `uploadQueue`, keyed by client-generated `localId`. The blob lives in the row.

```text
{
  localId:         string (uuid)            // client-side identity until uploadId arrives
  uploadId:        string | null            // server-assigned after init
  submissionId:    number
  scope:           "submission" | "entry" | "draft"
  scopeId:         number | null
  category:        AttachmentCategory
  caption:         string | null
  captureMetadata: ImageMetadataInput | null
  file:            Blob
  fileName:        string
  fileSize:        number
  fileType:        string
  chunkSize:       number | null            // assigned after init
  totalChunks:     number | null
  chunksUploaded:  number[]                 // hint; resume probe is authoritative
  status:          "pending" | "uploading" | "completing" | "failed"
  attempts:        number
  lastError:       string | null
  attachmentId:    number | null            // set on complete; lets the form swap placeholder for real
  attemptLog:      UploadAttempt[]          // bounded by MAX_ATTEMPTS; per-pass journal for replayability — see "Observability"
  createdAt:       number
  updatedAt:       number
}
```

### Lifecycle

1. **Operator picks a file.** Capture metadata is collected (image only), then a queue row is written with `status: pending`, `localId: crypto.randomUUID()`, blob attached. `enqueue` rejects empty files (`file.size === 0`) at the boundary so a confusing terminal-4xx doesn't bounce around the runner.
2. **Queue runner kicks.** Single-flight per browser tab AND across tabs — `run()` wraps in `navigator.locks.request("pipetree-uploads-runner", ...)`. Web Locks queue at the browser level; non-acquirers wait, the holder runs, the lock auto-releases when the holding tab closes (next tab takes over via `backgroundFetch.get(uploadId)` reattach). Cross-tab serialization is the difference between "two tabs both pick the same IDB row, both POST /init, both PUT chunks, one server session orphans" and "the queue is processed exactly once at a time, ever." Falls back to the unguarded loop on browsers without Web Locks (rare).

   Per row, the runner:
   - If `uploadId` is null → POST `/uploads/init`. Persist the assigned `uploadId` + `chunkSize` back to the row.
   - GET `/uploads/{uploadId}` once to learn `receivedChunks` (cheap cross-check on resume).
   - Missing chunks PUT `/uploads/{uploadId}/{n}` with `file.slice(n*size, (n+1)*size)` — **pooled, 3 concurrent** (sequential PUTs left field LTE idle between per-request overhead; the submission-level queue stays single-flight, this parallelizes within one upload). Completions record through a serialized persist chain (the IDB `update()` is read-merge-write; concurrent lanes would lose each other's chunks), appending `n` to `chunksUploaded` and bumping `updatedAt`. The first chunk error stops new launches, in-flight lanes settle (their chunks still land and probe-credit on the next pass), then the pass fails. Under Background Fetch, the byte-count proxy (`floor(uploaded / chunkSize)`) writes `chunksUploaded` from the BG progress event so a reload mid-fetch shows real progress before `doProbe` reconciles.
   - When all chunks present: POST `/uploads/{uploadId}/complete`. Replace the optimistic placeholder in form state with the returned `Attachment`.
   - Delete the queue row.
3. **Failure classification matters.** Three channels, not one (`classifyUploadFailure`):
   - **Transient** (5xx, network, 408, 429): exponential backoff (1 / 2 / 4 / 8 / 16 / 30 / 60 s) — but **only zero-progress passes count** toward MAX_ATTEMPTS (7). A pass that landed ≥1 new chunk resets the counter (`resolveFailureOutcome`): progress proves the link works intermittently, the resume probe makes retries free, and a pass that moved the upload forward must never be the one that kills it. The runway exists for the connectivity transitions field phones actually live through — screen lock mid-upload, the sticky-WiFi window of a distant WiFi→LTE handoff — where every fetch aborts fast and the old 31-second ladder burned out before the network settled (2026-06-11 incident). Failures during such windows often surface at Apache as `AH02608 read request body failed` with empty-body 400/408 responses — distinguishable from app-level chunk rejections, which log `[uploads.chunk] size mismatch` server-side and return a JSON problem body.
   - **Terminal** (4xx that won't change on retry — invalid `category`, removed draft, expired *upload* session at `/complete` (409); NOT auth expiry, which is the Auth channel below): `doInit` / `doProbe` / `doComplete` throw `TerminalUploadError`. `processOne`'s catch jumps straight to `attempts = MAX_ATTEMPTS` so the row fails immediately instead of churning all five attempts on a permanently bad request. 403 is terminal — an authenticated caller being refused won't change on re-auth.
   - **Auth** (401 from any step, page-side or via the SW broadcast's `status` field): the session expired mid-upload — the chunks already PUT are durable server-side and the Blob is durable in IDB, so burning the upload would discard recoverable work. The row parks as `status: pending_auth` (no attempt bump, no backoff, `upload.auth-parked` warning to Sentry). Each runner pass with parked rows probes the session once (GET `/api/profile`); on success all parked rows flip back to `pending` and resume. Kicks are user-driven (mount / visibility / online), so there's no retry spin against a dead session. UI surfaces (pill, file rows, thumbs) render parked rows as "Sign in to resume" — action-needed amber, not lost work.
   - 410 from the resume probe is a special case — clears `uploadId` so the next pass re-inits from scratch.
4. **GC + quota.** At runner start, `gcExpiredFailedRows()` drops failed-max rows older than 7 days — without it, every permanently-failed file kept its full Blob in IDB forever and eventually `QuotaExceededError` made new uploads silently fail to enqueue. `enqueue` catches that quota error explicitly and rethrows with a "free space, dismiss failed uploads" message. New `discard(localId)` export lets UI surface a manual dismiss button without the network DELETE that `cancel()` does.
5. **Resume** — on `visibilitychange → visible`, on `online`, on app open: scan queue for `pending | uploading | failed` rows and restart the runner. `pending_auth` rows ride the same triggers — each runner pass probes the session when parked rows exist and unparks them all once it succeeds.

### Background Fetch (Android upgrade)

> **Engine/supervisor model (2026-06-12 redesign).** BG Fetch is the PRIMARY transfer engine on capable browsers — engine choice is by *capability*, never by error outcome; the in-page loop is the engine for browsers without the API (iOS, Firefox, desktop), not an error fallback. Engine failures (stuck watchdog, `bad-status`, SW failure broadcasts) throw into the supervisor's catch, ride the same progress-aware ladder as everything else, and the next pass probes + **re-registers BG Fetch** for whatever's still missing. The single demotion to in-page is registration-API breakage (`backgroundFetch.fetch()` throwing → per-row `backgroundFetchAbandoned`).
>
> History: a 2026-06-11 kill switch disabled this pathway on the theory that Chromium shipped corrupt chunk bodies. That was a misattribution — the rejected PUTs were Apache aborting connection-truncated bodies (`AH02608`) during lock/WiFi-handoff windows, i.e. network weather. The real defect was supervision: the SW failure broadcast terminal-failed rows at MAX_ATTEMPTS with no retry. Chromium correctly finalizes a registration on an answered 4xx (`bad-status`) — the retry responsibility is the supervisor's, and now it takes it.

When `'backgroundFetch' in serviceWorkerRegistration` is true AND the queue has work:

```text
// `.ready` is timeout-wrapped in the real impl — it hangs forever in
// dev, where Serwist is disabled unless DEV_SW=1.
const reg = await Promise.race([navigator.serviceWorker.ready, timeout(10s)]);
await reg.backgroundFetch.fetch(uploadId, [
  // one Request per still-missing chunk
], {
  title: "Uploading photo…",
  // Chrome may silently refuse the registration if the icon URL 404s.
  icons: [{ sizes: "192x192", src: "/branding/icon-192.png", type: "image/png" }],
  downloadTotal: 0,
});
```

The browser drives the chunk PUTs from then on, surviving app-switching and screen-lock.

**Batch chaining (sw-chain.ts):** Background Fetch only carries the *registered* upload — starting the next row was the page runner's job, and frozen JS can't run it, so a pocketed multi-photo batch stalled after upload 1. After `backgroundfetchsuccess`/`backgroundfetchfail` (post-broadcast), the SW runs a chain step: skip if any window client is *visible* (a live page owns its queue; `cleanupSiblingRow` kicks it), else pick the oldest `pending` row from the shared IDB queue, probe/init its session, and register its Background Fetch — the batch drains serially in the background exactly like the foreground. Coordination is lock-free on purpose (a frozen page can hold the Web Lock indefinitely): the visible-client guard plus `backgroundFetch.fetch()`'s duplicate-id throw prevent double-driving; the worst race outcome is an orphan session the 24h sweep GCs. Aborts don't chain — they're page-initiated, and that page is alive.

The service worker listens for three event kinds:

- **`backgroundfetchsuccess`** — POSTs `/complete` and broadcasts the resulting `Attachment` on the `pipetree-uploads` BroadcastChannel. The page-side runner's late-fallback waiter catches it. Treats 404/410 as "page already won the race" and skips the broadcast.
- **`backgroundfetchfail`** — broadcasts `{ type: "failed", error }` so the page-side runner rejects cleanly instead of waiting for the stuck-watchdog.
- **`backgroundfetchabort`** — same broadcast as fail. Without this listener, a user-cancelled or browser-aborted registration silently dropped events and the page's stuck-watchdog was the only signal that something went wrong.

All three handlers log a full registration snapshot (`id`, `result`, `failureReason`, `uploaded`, `uploadTotal`, `recordsAvailable`) for diagnosis.

iOS has no `backgroundFetch` member; capability check skips this block; queue runs from the page. Same protocol either way.

### Wake Lock (foreground)

While the queue is non-empty AND visible, request `navigator.wakeLock.request("screen")`. Released when queue empties or page backgrounds. Doesn't help app-switching, does help "operator left the phone awake watching the upload bar." Trivial bolt-on; can land separately.

## Resilience guarantees

| Event | Outcome |
|---|---|
| Network drop mid-chunk | Chunk PUT rejected/timed out. Retry with backoff. Other chunks unaffected. |
| Network swap (LTE → Wi-Fi) | New IP, server doesn't care. Next chunk PUT succeeds. |
| Page closed mid-upload | Queue persists in IDB. On reopen, resume probe identifies what landed; remaining chunks PUT. |
| iOS backgrounded mid-upload | In-flight chunk gets ~30 s SW grace, often completes. Subsequent chunks pause until app reopens. |
| Android backgrounded with Background Fetch active | Browser carries the upload through (pauses/resumes across connectivity loss); SW finalizes on success. If the registration dies (`bad-status` from an answered 4xx — e.g. Apache aborting a connection-truncated body), the row requeues as `pending`, rides the progress-aware ladder, and the next pass re-registers BG Fetch for the remaining chunks. |
| Tab suspended longer than the 60s stuck-watchdog threshold | Poll watchdog detects the suspension gap (next tick fires after a >5s wall-clock gap), resets the progress baseline so BG Fetch gets a fresh awake-time window to demonstrate movement. Prevents false-positive aborts on screen-lock / app-switch where the watchdog itself slept rather than the upload. |
| Server restart mid-upload | Chunks on disk survive. `UploadSession` row survives. Client resumes from probe. |
| Operator discards draft mid-upload | DELETE `/uploads/{uploadId}` cancels server-side; queue row removed. |
| Two tabs upload the same file | Two `localId`s, two `uploadId`s. Each runs its own queue. Last-write-wins on the form state, which is acceptable (entry has both attachments anyway via the unified attachments table). |
| `UploadSession` expires before complete | 409 on next chunk PUT (`Upload session expired`). Client re-runs init from the still-queued blob; previous staging dir GC'd. |
| Draft finalizes mid-upload | `finalizeDraft` re-points the in-flight `UploadSession` (scope: draft → entry, scopeId: draftId → entryId) inside the same transaction that creates the entry. The next chunk PUT validates against the new entry and succeeds — operator's chunks already on disk are preserved. |
| Entry deleted mid-upload (no migration target) | Probe-side 410 catches it on reattach, or chunk PUT 409 catches it mid-stream. Page wipes uploadId, re-inits would fail at /init's scope-target check — terminal failure surfaced to operator. |

## Capability detection summary

```text
hasBackgroundFetch  = 'backgroundFetch' in serviceWorkerRegistration
hasBackgroundSync   = 'sync' in serviceWorkerRegistration  // unused — covered by visibility resume
hasWakeLock         = 'wakeLock' in navigator

iOS-typical: { fetch, sync, wakeLock } = false except wakeLock since 16.4
Android-typical (Chrome): all true
```

Single code path, capability-gated upgrades.

## Failure visibility

- Per-photo progress in the existing photo strip — chunk granularity, not byte granularity, is fine. Show "3 / 8 chunks" or a percentage bar.
- A footer pill ("2 photos pending upload") appears when the queue has any non-`complete` rows. Clicking opens a small panel listing the rows + manual retry / discard.
- A `failed` row with `attempts >= max` surfaces a non-blocking warning. Discarding doesn't delete the file from the server (it never made it); the operator can re-pick the same photo to start a fresh queue row.

## Observability

Captured Sentry events answer one question: *"This upload failed for the operator — what was the journey, and what was the environment?"* Transient retries are **not** captures; they live in the journal.

### Capture triggers

Five paths fire a Sentry event:

1. **Runner terminal failure** — `processOne`'s catch, when status flips to `failed` (either a `TerminalUploadError` short-circuit, or MAX_ATTEMPTS exhausted on transient errors). Fires `Sentry.captureException(err, ...)`.
2. **SW engine failure** — captured on the SW side (`sw.bgfetch.fail`, warning, with the HTTP statuses read off the registration records). The page-side `markSiblingRowFailed` no longer captures — an SW failure broadcast is an *engine* failure, and its page-side handling is a requeue (`pending` + kick), not an upload failure (engine/supervisor redesign). The runner's own terminal capture (1) covers true deaths.
3. **Auth park** — `parkRowForAuth` (warning, `upload.auth-parked`), when a 401 parks the row as `pending_auth` instead of failing it. Recoverable by design; the unpark needs no event.
4. **Crash detection** — the black box's boot-time detector (`upload.crash-detected` error / `upload.evicted-hidden` warning), when a prior context died while uploads were armed. See "Crash forensics (black box)".
5. **Frozen resume** — `processOne` pickup (warning, `upload.frozen-resumed`), when a row in `uploading`/`completing` resumes with `updatedAt` staler than 5 minutes. The field scenario is "upload sat at N% until the operator looked at the phone": something froze with work in flight and no pathway kept chunks moving. Tags carry the pathway evidence (`bgRegistered` / `bgAbandoned` / `bgSupported`) to distinguish BG-Fetch-unsupported vs API-broken vs registered-but-wedged; the black-box journal tail rides in `contexts.uploadJournal`. Stale `pending` rows don't qualify (normal closed-app resume).

Cancellations (`cancel()`, `discard()`) are operator-intentional and don't fire captures.

### Payload

| Field | Where | Purpose |
|---|---|---|
| `tags["upload.id"]` | identity | filter by localId |
| `tags["upload.scope"]` | identity | filter by entry/draft/submission |
| `tags["upload.serverId"]` | identity (when present) | filter by server-side uploadId |
| `tags["upload.scopeId"]` | identity (when present) | filter by entry/draft id |
| `tags["upload.source"]` | identity | `"runner"` vs `"sw-broadcast"` |
| `tags["upload.terminalKind"]` | classification | `"max-attempts"` / `"terminal-error"` / `"sw-broadcast"` / `"auth-parked"` / `"frozen-resume"` |
| `contexts.upload` | current state | row snapshot at capture time (uploadId, chunkSize, totalChunks, chunksUploaded count, attempts, isTerminal) |
| `contexts.uploadHistory` | per-attempt journey | the row's full `attemptLog` — each pass's phase, pathway, chunk delta, and error |
| `contexts.uploadEnvironment` | environment snapshot | `online`, `hasBackgroundFetch`, `hasWebLocks`, `visibilityState`, `userAgent` |

### `attemptLog` — the per-pass journal

```text
UploadAttempt {
  n:                       number              // attempts counter at this pass
  startedAt:               number              // ms epoch
  endedAt:                 number              // ms epoch
  phase:                   "init" | "probe" | "chunks" | "completing"
  pathway:                 "bgfetch" | "inpage" | null
  chunksUploadedAtStart:   number
  chunksUploadedAtEnd:     number
  error:                   string
}
```

Entries are only persisted at failure exit — successful passes don't write to the journal because the row gets deleted on success. The runner appends one entry per `processOne` pass that throws. `markSiblingRowFailed` appends one entry with `phase: "chunks"` / `pathway: "bgfetch"` (the SW only fires for in-flight BG Fetch registrations). The journal is bounded by `MAX_ATTEMPTS` so storage stays fixed. Fields are non-nullable everywhere because in-flight entries are never persisted; consumers don't need to defend against null.

Critically: the journal is the *only* per-attempt persistence. Sentry breadcrumbs are supplementary (transition logs in the rolling buffer), but breadcrumbs evict and don't survive across `processOne` calls reliably — the journal is the load-bearing record.

### Breadcrumbs

`log()` mirrors to `Sentry.addBreadcrumb` with a per-call classification:

- **`"transition"` (default)** — meaningful state changes (`runner.lock-*`, `bgfetch.start`, `bgfetch.winner`, `broadcast.*`, etc.). Level `info`. Mirrored to Sentry; kept in the rolling buffer; attached to any capture in the page session.
- **`"tick"`** — high-frequency heartbeats (`bgfetch.poll` at 1Hz, `inpage.chunk` per-chunk). **Console-only — not mirrored to Sentry.** The 100-event rolling buffer is count-based regardless of breadcrumb level, so debug-level ticks would still evict transitions; skipping the mirror outright is simpler than configuring a `beforeBreadcrumb` filter at SDK init.
- **`"off"`** — console-only, no breadcrumb. Reserved for noise with no diagnostic value.

### What's NOT captured

- Per-chunk failures (the prior implementation's mistake — they're internal retry signals, not user-visible failure).
- Successful uploads (no event; the IDB row is deleted on success).
- Operator-cancelled uploads.
- Long-pending uploads — the server-side sweep at 24h still captures `upload.abandoned` for truly-dead sessions. Client-side "uploads stuck in retry loops" surface via the journal in the eventual terminal capture if the row exhausts MAX_ATTEMPTS.

### Crash forensics (black box)

Everything above relies on JS running at failure time. The one failure mode that breaks that assumption is **renderer death** — iOS memory-pressure kill, Android tab discard, OS eviction. No exception fires, no breadcrumb uploads; Sentry sees nothing. `src/lib/uploads/black-box.ts` closes the gap with a flight-recorder:

- **Journal** — every `log()` transition and `emitForRow` status emission is mirrored **synchronously to localStorage** (a ring buffer, ~120 entries). IndexedDB writes are async and lose the tail at kill; localStorage doesn't. Entries carry timestamp, tab id, visibility state, online flag, and — where the browser exposes `performance.memory` (Android Chrome, the platform where the crashes happen) — the JS heap in MB (`h`), so the tail reads as a **memory trajectory**, not just a step sequence. `bgfetch.poll` is excluded (1 Hz churn, no signal).
- **Sentinel** — armed (with a 10 s heartbeat) exactly while the runner loop has eligible rows; disarmed when the queue drains. `pagehide` marks a clean exit instead of disarming, so a bfcache resurrection can un-mark it. Each beat also records `heapMB` / `heapLimitMB` when available.
- **Detector** — on next boot (`UploadResume`, before the first kick), any sentinel entry with a stale heartbeat is a context that died mid-upload. Classification:
  - `pagehide` fired → **clean exit** (operator navigated/closed; resume handles it; not captured).
  - no `pagehide`, last seen **hidden** → `upload.evicted-hidden` (warning) — background eviction, normal-ish OS behavior.
  - no `pagehide`, last seen **visible** → `upload.crash-detected` (error) — the page died under the operator's thumb. The capture carries the journal tail as **pre-stringified lines** (`formatJournalLine` — raw objects nested in Sentry contexts flatten to `"[Object]"` under `normalizeDepth`; strings survive), plus `heapAtLastBeatMB` / `deviceMemoryGB` tags for the OOM hunt.
- **Crash-adjacent replay** — after capturing a death, the detector manually starts a session replay for the recovery load (`Sentry.getReplay().start()`): the retry runs on the same device under the same conditions, so the *next* death has footage. The dying session itself can never upload its buffer (a process kill throws no error, and `replaysSessionSampleRate` stays 0 by design).
- **Server correlation** — `/init` stores `clientUserAgent` + `clientTabId` on `UploadSession`; the abandonment sweep includes both, so `upload.abandoned` events join against client-side crash reports.
- **Browser crash reports** — the `Reporting-Endpoints` header (next.config.ts) points Chromium's `crash` report type at `POST /api/reports`, which forwards to Sentry as `browser.crash-report` with the browser's own reason (`oom`, `unresponsive`). Safari doesn't implement the Reporting API; the black box covers that side.

### End-to-end trace (`uploads:trace`)

Every upload's full story, durable and queryable without Sentry — the flight recorder lands with the aircraft:

- **Client side**: the queue row carries a milestone trace (`UploadQueueItem.trace`, capped at `TRACE_CAP` 60) appended at lifecycle *decisions* — `enqueue`, `init`, `pathway.bgfetch`/`pathway.inpage`, `bgfetch.abandoned`, `completing`, `frozen-resume`, `auth-park`/`auth-unpark`, `attempt-failed`. Per-chunk timing is deliberately absent — the reverse proxy's access log already records every chunk PUT with status; the trace carries the *decisions*.
- **Ship on finalize**: the page-side `doComplete` POSTs the trace as the (optional) `/complete` body. The server persists it as an `UploadTrace` row — sidecar, no FKs (diagnostics never block domain deletes) — alongside its own markers: `initAt`, `completedAt`, chunk counts, `saveAttachmentMs`, `finalizedBy`. SW-finalized uploads post bodyless → server markers only. Invalid/absent bodies are dropped, never a 4xx: finalizing is not hostage to diagnostics.
- **Failure side**: failed uploads don't reach `/complete`, so their journey rides the existing Sentry captures instead (`attemptLog` + journal tail).
- **Reader**: `pipetree uploads:trace <uploadId|prefix|attachmentId>` renders the merged client+server timeline oldest-first, flagging >60s gaps (a multi-minute hole between milestones is usually the story). 30-day TTL, pruned by `uploads:sweep`.

Complementary, not redundant, with the captures above: the e2e trace covers the happy/recovered path (which previously left no record at all); the event captures cover deaths and stalls that never reach `/complete`.

## Cross-context coordination (BroadcastChannel)

Both the page and the service worker can call `/complete` for a given
`uploadId`. The SW is the **primary** finalizer; the page-side
`/complete` is a fallback for old SW builds without the
`backgroundfetchsuccess` handler.

- **Live page (happy path)**: when Background Fetch reports
  `result === "success"`, the page-side runner does NOT immediately
  call `/complete`. Instead it awaits the existing `broadcastP`
  waiter (armed at the top of `runViaBackgroundFetch` with a 30-min
  timeout) for up to 30 seconds. The SW's `backgroundfetchsuccess`
  handler runs in parallel: it POSTs `/complete`, gets 201, and
  broadcasts the resulting `Attachment` on `pipetree-uploads`. The page
  picks up the broadcast via `broadcastP` and uses its attachment
  data directly — no redundant page-side `/complete` POST, no race
  for the finalization lock, no 404/410 noise in the console. Only
  if 30 s passes with no broadcast (old SW build / SW handler
  crashed) does the runner fall through to its own `/complete`.
- **Dead page**: the SW's `backgroundfetchsuccess` handler calls
  `/complete` and broadcasts the result. Any client that comes back
  online and reattaches to the registration listens on the same
  channel and finishes its IDB row cleanup.

When the page-side `/complete` fallback DOES fire (old SW, slow
network, etc.) and loses the race, it gets either 404 (server
already deleted the session — `loadSessionForCtx` returns
`not_found`) or 410 (the deleteMany lock counts 0 — both calls
arrived during the same window). `doComplete` treats them
identically: returns null → caller waits 5 s for a late broadcast
via a second `awaitBroadcastedComplete` arm.

**Reattach pre-flight.** When the page reattaches to an existing BG
Fetch registration mid-upload (page reload / process death /
intentional refresh), the runner first runs the GET probe. On 404
or 410 the underlying server-side session is gone (GC'd, expired,
or scope target removed) — the runner aborts the stale
registration, wipes IDB state, and lets the next pass re-init from
scratch. Without this, BG Fetch would resume against a dead
session, every chunk PUT would 4xx, and BG Fetch would report
`bad-status` as unrecoverable.

**Multi-waiter map.** The broadcast waiter map is
`Map<uploadId, Set<callback>>`. Both the original 30-min waiter
(armed at the top of `runViaBackgroundFetch`) and the optional 5 s
late-fallback waiter (armed only after page-side `/complete`
returns 404/410) live in the Set for the same uploadId. A
single-value `Map<uploadId, callback>` would drop one when the
second arm overwrote it — the SW's broadcast would land in nowhere
and the upload would finish with `attachment: undefined`.

**Cross-tab cleanup.** IDB is shared per-origin: if Tab A finishes
an upload, Tab B's queue row points at the same `uploadId` and
would otherwise keep retrying (chunk PUT → 4xx → re-init from byte
zero, re-uploading the whole file). When ANY tab sees a `complete`
broadcast, the listener finds the sibling local row, deletes it,
and emits `complete` with the attachment so Tab B's UI converges
on the same final state as the tab that drove the upload. Web
Locks prevent the contention from happening in the steady state;
this cleanup covers the case where Tab A held the lock, finished,
released, and Tab B then picked up where the same `uploadId` had
already been finalized.

**Self-abort gate.** When the page itself calls `bgReg.abort()` —
either because the stuck-watchdog tripped and the runner is falling
back to the in-page chunk loop, OR because the reattach-session-gone
probe found the server-side session vanished — the SW receives a
`backgroundfetchabort` event and broadcasts a payload of shape
`{ type: "failed"; uploadId; error }` (typically `error: "aborted"`
for this path). Without a gate, that broadcast would feed back into
the page's own `markSiblingRowFailed` handler and terminal-fail the
row mid-recovery (spurious `upload.failed.sw-broadcast` Sentry
event, UI flips to "failed" before the in-page loop finishes). The
runner tags abort-bound `uploadId`s in an `expectedAbortIds` Set
before calling `bgReg.abort()`; `markSiblingRowFailed` consumes the
tag and no-ops, leaving the recovery to play out. Other tabs that
didn't initiate the abort have no entry in their copy of the Set
and still run the cross-tab cleanup as expected.

## Out of scope

- **True iOS background upload.** Apple won't allow it; not in this
  spec. The Wake Lock + visibility-resume + chunked-upload
  combination is the iOS-side win.
- **Server-pushed completion notifications.** Completion is delivered
  via the per-tab `BroadcastChannel("pipetree-uploads")` from whichever
  context (page or SW) wins the `/complete` race. No SSE/WebSocket
  layer.
- **Cross-tab queue coordination.** Each tab runs its own queue; if
  the operator opens two tabs and picks the same file in both, two
  uploads happen. Acceptable on an internal tool — easier than a
  `BroadcastChannel`-based lock.
- **Chunk-level encryption / deduplication.** Out of scope; chunks
  are just byte ranges of the original file.
- **Native-app wrapper.** A Capacitor shell would unlock real iOS
  background uploads but is a different decision.
