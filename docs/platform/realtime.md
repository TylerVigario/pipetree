---
implementedBy:
  - src/lib/realtime/registry.ts
  - src/lib/realtime/notify.ts
  - src/app/api/realtime/submissions/[id]/route.ts
  - src/app/api/submissions/[id]/changes/route.ts
  - src/app/(dashboard)/submissions/[id]/use-change-stream.ts
stability: mixed
---

# Real-time transport

Server-pushed deltas over Server-Sent Events, replacing polling as
the primary read path for surfaces where stale-by-10s costs the
operator real time. Submission editor is the first surface; the same
primitive rolls forward to project detail, address detail, and audit
live tail.

This is a **transport upgrade, not a state-model change.** The reducer
in [`docs/architecture/submission-editor-state.md`](../architecture/submission-editor-state.md)
already accepts the same `changesMerged` action regardless of whether the
trigger was a polling GET or an SSE event — switching transports is one
hook (`useChangeStream`), no consumer changes.

## Why SSE

The broadcast is unidirectional: `notifySubmissionChange()` fires
`{ kind: "delta" }` server → client and the client then fetches
`/changes` for the authoritative data. The client never pushes anything
over the realtime channel. Full WebSocket bidirectionality would be
wasted protocol surface — and it carries real costs:

| Concern | WebSocket on iOS PWA | SSE on iOS PWA |
|---|---|---|
| Background suspension | Connection killed; hand-rolled reconnect needed | Connection killed; `EventSource` reconnects natively when foregrounded |
| Cellular ↔ Wi-Fi transitions | Silent drop; client must detect via heartbeat + ping/pong | Native reconnect handles it |
| Battery on long-lived connections | Constant frame overhead | Pure HTTP/1.1 chunked stream — cheaper |
| Reverse-proxy story | Needs `Upgrade` rewrite rules; some proxies block WS | Plain HTTP — no special transport |
| First-event delivery on iOS ≤15 | Fast | Was buggy (the 1MB-buffer issue); fixed in iOS 16+ |

The one real argument for WebSocket was speculative future capacity —
bidirectional channel for presence, typing indicators, peer-ack
protocols. None of those are queued; if they ever land they get their
own transport (or get folded into the existing HTTP write surface).
Speculative future capacity doesn't justify the present-day cost of
custom reconnect, WS-proxy complexity, more battery use, and iOS
lifecycle pain.

## Architecture

Single Node process. Connection registry lives in process memory:

```ts
type ChannelKey = `submission:${number}` | `project:${number}` | `address:${number}`;
const subscribers: Map<ChannelKey, Set<Connection>> = new Map();
```

`subscribe(channel, conn)` adds; auto-`unsubscribe` on connection close;
`broadcast(channel, payload)` emits to all subs. Pure data structure,
no Next, no DB. Lives in [`src/lib/realtime/registry.ts`](../../src/lib/realtime/registry.ts).
The `Connection` interface is `{ send(payload: string), on("close", listener) }`
— the SSE route handler at
[`src/app/api/realtime/submissions/[id]/route.ts`](../../src/app/api/realtime/submissions/[id]/route.ts)
wraps a `ReadableStreamDefaultController` in an object that satisfies
this, so the registry stays transport-agnostic.

The SSE stream is a regular Next route handler — no HTTP `Upgrade`
intercept, no custom server hook. `getApiContext` authenticates the
request like any other API route, `canAccessSubmission` authorises
against the submission (owner OR a registered collaborator OR PM+),
and the response is `text/event-stream` with the registry-driven
write loop attached.

The split — SSE notifies, HTTP delivers — is the load-bearing choice
for backgrounded PWAs. Operators routinely background the editor
(phone lock, camera app, device in holster), and iOS Safari closes
long-lived connections aggressively when suspended. The cursor in
`/changes?since=` is what guarantees recovery on foreground,
regardless of whether the SSE stream stayed connected. See "Delivery
guarantees" below.

## Wire protocol

URL: `https://<host>/api/realtime/submissions/{submissionId}`

Each frame is a single SSE `data:` line ending in a blank line, plus
optional `:`-prefixed comments for keepalive:

```text
data: {"kind":"delta"}\n\n        # Something changed; client fetches /changes?since=<lastSince>
:ping\n\n                         # Heartbeat comment (every 30s); EventSource ignores
:open\n\n                         # One-shot comment on connect (defeats proxy first-byte buffering)
```

That's the entire surface today. **The stream doesn't carry payload
data** — it's a notification channel. All authoritative data flows
through the existing HTTP `GET /api/submissions/{id}/changes?since=<iso>`,
with the same auth checks, same cursor semantics, same shape. SSE
just tells the client *when* to fetch instead of polling on a 10s
clock.

This split serves three purposes:

1. **Auth stays at the HTTP boundary.** Every `/changes` fetch
   revalidates the session; the SSE stream relies on the same session
   that was valid at handshake.
2. **Service worker (Serwist) caches `/changes` responses.** SSE-pushed
   data wouldn't go through SW.
3. **Server can over-emit `delta` without hurting correctness.**
   Multiple notifications collapse into one `/changes` fetch on the
   client (debounced ~200ms).

### Channels

URL path determines subscription scope. One EventSource per channel
per tab — no multiplexing. Switching surfaces means closing one
stream and opening another.

| Path | Channel key | Surface | Phase |
|---|---|---|---|
| `/api/realtime/submissions/{id}` | `submission:{id}` | Submission editor | 1–4 |
| `/api/realtime/projects/{id}` | `project:{id}` | Project detail page | 5 |
| `/api/realtime/addresses/{id}` | `address:{id}` | Address detail page | 5 |

## Delivery guarantees

The SSE stream provides **at-most-once** delivery: no app-layer retry,
no queue, no ack. Frames written to a closed (or about-to-be-closed)
connection are lost. Heartbeat comments every 30s keep proxies from
idle-closing the stream, but broadcasts during a network-blip window
go nowhere.

The application-level guarantee is **at-least-once via the cursor**:
every successful `/changes?since=<lastSince>` fetch advances `lastSince`
to the server's `now`. On reconnect — for any reason: SSE dropped,
polling fallback recovered, PWA foregrounded, deploy completed — the
client refetches from `lastSince` and the server returns everything
that changed in the gap.

**The cursor is the contract.** The SSE stream is a wake-up signal;
the HTTP `/changes` endpoint and its cursor are what make the system
reliable. Treating the stream as the source of truth for state would
require an app-level retry queue, ack protocol, and resumable
subscription cursor — all of which would duplicate what
`/changes?since=` already does over HTTP.

## Server side

### Auth at handshake

The SSE GET is a regular HTTP request — `Cookie:` header carries the
better-auth session cookie; service tokens (when they're widened in
to the realtime surface) would use the same `Authorization: Bearer`
shape as today.

The route handler at
[`src/app/api/realtime/submissions/[id]/route.ts`](../../src/app/api/realtime/submissions/[id]/route.ts)
calls `getApiContext(request)` (same path as every other API route)
which resolves to `{ source, userId, role }`. If unauthorized, the
handler returns `401`. If authorized, it additionally checks
resource access:

- `submission:{id}` — caller must own the submission, be a registered
  collaborator on it, or be PM+ (via `canAccessSubmission`).
- `project:{id}` — same as visiting the project page.
- `address:{id}` — same as visiting the address detail page.

Failure to authorize returns `403` before the stream opens.

### Broadcast call sites

Every write that mutates submission-scope state emits a delta:

- `POST /api/submissions/{id}/<type>` — entry create
- `PATCH /api/submissions/{id}/<type>/{entryId}` — entry edit
- `DELETE /api/submissions/{id}/<type>/{entryId}` — entry delete
- `PATCH /api/submissions/{id}/drafts/{draftId}` — draft save
- `POST /api/submissions/{id}/drafts/{draftId}` — draft finalize
- `POST /api/attachments/sessions/{uploadId}/complete` — attachment upload (finalize)
- `DELETE /api/attachments/{id}` — attachment delete
- `PATCH /api/submissions/{id}` — submission row edit

All ~25 endpoints emit `broadcast("submission:{id}", { kind: "delta" })`
**after the DB write commits.** Implementation centralizes via a thin
wrapper to avoid drift, but the contract is "broadcast on every
successful mutation."

Phase 5 surfaces (project, address) get the same treatment — every
mutation that touches their derived state broadcasts to their channel.

### Heartbeat

Server writes a `:ping\n\n` comment line every 30s. EventSource
ignores comment frames (they don't surface as `message` events), but
they keep intermediaries (Apache mod_proxy_http, mobile carriers,
corporate proxies) from idle-closing the stream. Dead-conn detection
is delegated to the browser — `EventSource.onerror` fires when the
stream breaks, and the browser auto-reconnects via the standard
EventSource lifecycle.

## Client side

### useChangeStream

The hook in
[`src/app/(dashboard)/submissions/[id]/use-change-stream.ts`](../../src/app/(dashboard)/submissions/[id]/use-change-stream.ts)
runs an SSE path alongside (not replacing) the polling fallback:

1. **On mount:** `new EventSource('/api/realtime/submissions/{id}')`.
   Arm the 10s polling fallback timer in parallel — an
   `EventSource` that fails to open (e.g. `npm run dev:fast`,
   where the SSE route may not be registered) would otherwise
   leave the client with no transport at all. A successful `onopen`
   clears the timer before it fires.
2. **On `delta` message:** debounce 200ms, then fetch
   `/changes?since=<lastSince>`, dispatch existing `changesMerged` action
   with `transport: "live"`. The reducer reads `transport` to drive
   the indicator (`live` for SSE-driven fetches, `polling` for fallback).
3. **On `error`:** the browser auto-reconnects. We don't close, don't
   schedule a manual retry — we just dispatch `liveDisconnected` so
   the indicator flips to "polling" and arm the polling fallback. The
   next `onopen` clears polling again.
4. **On reconnect success (`onopen` after a previous `onerror`):**
   immediately fire one `/changes?since=<lastSince>` fetch to catch
   up on events missed during the disconnect, then resume SSE-driven
   fetches and stop polling.
5. **On `visibilitychange` to visible:** fire one immediate
   `/changes?since=` fetch. Open a fresh EventSource if we closed it
   on offline.
6. **On `online`:** same as visibility wake.
7. **On `offline`:** close the EventSource (so its native auto-reconnect
   doesn't burn battery dialling a server we can't reach) and pause
   polling. Re-opens on the next online/visibility event.

No exponential backoff, no reconnect-attempt counter, no manual
reconnect timer — EventSource owns the lifecycle.

### Indicator

The submission header dot has four states:

- **Green (live)**: SSE connected, last delta or open <60s ago.
- **Yellow (polling)**: SSE down, polling fallback active.
- **Amber (paused)**: tab hidden / offline.
- **Red (error)**: last `/changes` fetch failed.

Transport state is observable; an operator with a flaky connection
can see *why* their list isn't updating instantly.

## Failure modes

### Deploy

`server.ts`'s graceful shutdown (see
[`deployment.md`](deployment.md) "Shutdown contract") drains
in-flight HTTP requests, then force-closes the residual after a 30s
cap. Open SSE streams ride out as in-flight requests — they're closed
when the cap fires. Clients see the stream end, the EventSource
auto-reconnect attempts begin, and the polling fallback covers the
gap. Once the new server is up (`systemctl restart` completes in
~2s), the next reconnect attempt succeeds and SSE resumes. **Brief
"polling" indicator flicker on every deploy is the only operator-
visible artifact.**

### Network blip

Same path as deploy: stream closes, EventSource auto-reconnects,
polling fallback covers the gap. If the blip is <30s, polling fills
the gap and SSE comes back; operator may not even notice.

### PWA backgrounded

Operators routinely background the editor mid-shift. Behavior:

- **SSE:** browser-dependent. iOS Safari closes the connection
  within ~30s of background; Android Chrome usually keeps it alive
  but throttles JavaScript to 1Hz; desktop typically keeps it alive
  with similar throttling. Either way, we can't deliver during
  background.
- **Polling:** paused while `document.visibilityState !== "visible"`
  (existing behavior, see
  [`multi-device-editing.md`](../entry/multi-device-editing.md)
  "Polling loop / Pause conditions"). No fetches fire while hidden.
- **Recovery on foreground:** `visibilitychange` → visible fires the
  immediate `/changes?since=<lastSince>` fetch. EventSource auto-
  reconnect runs in parallel. The catch-up fetch is what restores
  state; the reconnected stream is what restores the live indicator.

EventSource's native reconnect is the key advantage over WS here —
no hand-rolled backoff + handshake retry, no fragile state machine
to maintain across the lifecycle event.

### Prolonged offline

`navigator.onLine === false` pauses polling and closes the
EventSource (same path as today). On reconnect, the visibility-change
handler fires an immediate `/changes?since=<lastSince>` fetch and
opens a fresh EventSource.

### Session expiry mid-stream

better-auth session expiry isn't checked again after the SSE
handshake. The stream keeps emitting until disconnect or until the
client's next `/changes` fetch returns 401. **This is intentional for
the initial cut.** If an operator's session expires during a long
shift, they can still read but their next save will 401, kicking them
to login. Future hardening could close stale streams periodically;
out of scope today.

## CSP

[`next.config.ts`](../../next.config.ts) `connect-src` is:

```text
connect-src 'self' https://*.googleapis.com https://*.gstatic.com
```

SSE is same-origin HTTP and is covered by `'self'` — no scheme
allowance needed. The earlier `wss:` token (for the WebSocket
implementation) is no longer present.

The service worker's `connect-src` (separate, tighter policy in the
SW config) is also `'self'`-only; service workers don't proxy SSE,
but the EventSource lives on the page, not in the SW.

## Local development

`npm run dev` runs the same `server.ts` as prod with `dev: true` on
the Next app — webpack-based HMR + the SSE route + Serwist service
worker. Dev mirrors prod by default so realtime, PWA, and custom-
server behavior are all exercised by the everyday workflow. Webpack
HMR is slower than Turbopack, but realtime correctness is worth the
trade.

`npm run dev:fast` is the escape hatch — `next dev` (Turbopack, no
custom server, no SW). SSE still works through the Next route handler
on this path, but the graceful-shutdown behavior is gone, so it's
fine for UI iteration but not for testing prod-parity transport
behavior.

## Out of scope (today)

- **Multi-instance fanout.** The Phase-1 registry is in-process.
  Scaling to multiple instances would need pubsub fan-out (Postgres
  `LISTEN/NOTIFY` is the natural fit; we already have Postgres).
  Single-prod deployment makes this a non-issue today.
- **Presence indicators** ("X is editing this entry"). Separate
  primitive: a presence channel that broadcasts join/leave/active-
  field events. SSE one-way is fine for the read side; client →
  server presence pings would ride the existing HTTP write surface.
- **Typing indicators.** Subset of presence.
- **Server-pushed snapshots.** Today the server emits "something
  changed; go fetch." A future optimization would push the actual
  delta payload in the SSE frame to skip the round trip — trades
  cache-friendliness and SW interaction for latency. Defer.
- **Long-running session re-auth.** See "Failure modes / Session
  expiry."

## Migration

Five phases, each independently shippable. Phases 1–4 are shipped;
Phase 5 deferred.

1. **Server fanout primitive** ✓ shipped — `src/lib/realtime/registry.ts`
   with subscribe / auto-unsubscribe / broadcast. Pure data structure.
   Unit-testable.
2. **SSE route handler** ✓ shipped — Next route handler at
   `src/app/api/realtime/submissions/[id]/route.ts` opens a
   `text/event-stream` response, registers the SSE writer in the
   registry, holds the connection.
3. **Wire writers to broadcast** ✓ shipped — every submission mutation
   endpoint emits `broadcast("submission:{id}", { kind: "delta" })` on
   success via a centralized wrapper.
4. **Client transport** ✓ shipped — `use-change-stream.ts` opens
   `EventSource`, listens for delta, fetches `/changes`, dispatches
   existing `changesMerged`. Polling stays as fallback. 4-state indicator.
5. **Roll forward to other surfaces** — project detail, address
   detail, audit live tail. Each is a new channel + subscribe path.

After Phase 4, the submission editor is fully real-time. Phases 1–3
are server-side; Phase 4 is the client cutover; Phase 5 is broadening
the same primitive.

## Cross-references

- [`docs/entry/multi-device-editing.md`](../entry/multi-device-editing.md)
  — write contract (field-level optimistic locking, conflict modal).
  Stays unchanged; SSE speeds up the *read* side, not the write side.
- [`docs/architecture/submission-editor-state.md`](../architecture/submission-editor-state.md)
  — reducer + store architecture. Principle 5 ("Transport is
  interchangeable") is what makes this a one-hook change.
- [`docs/platform/auth.md`](auth.md) — better-auth
  session + role checks. The SSE handshake reuses `getApiContext`.
- [`docs/platform/service-tokens.md`](service-tokens.md) —
  Bearer-token auth for the truck companion app. Realtime is not on
  the service-token surface today (session-only via `canAccessSubmission`).
- [`docs/deployment.md`](deployment.md) "Shutdown contract" — graceful
  HTTP drain covers open SSE streams; polling fallback covers the
  deploy window.
