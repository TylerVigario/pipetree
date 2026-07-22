/**
 * Resumable-upload client queue runner.
 *
 * One in-tab singleton. `enqueue()` writes a row to IndexedDB and
 * kicks the runner. The runner walks pending rows serially:
 *
 *   pending  → POST /api/attachments/init → uploadId, chunkSize
 *   uploading → resume probe → loop missing chunks via PUT
 *   completing → POST /api/attachments/sessions/{id}/complete → Attachment
 *   complete → IDB row deleted, listeners notified
 *   failed   → exponential backoff up to MAX_ATTEMPTS, then surface
 *   pending_auth → parked on a 401 (session expired); unparked when
 *                  a session probe succeeds on a later pass
 *
 * Resume hooks (visibility / online / mount) call `kick()` to retry
 * `pending | uploading | failed` rows. Kicks are idempotent — the
 * runner uses an `inFlightLocalId` ref to single-flight per item.
 *
 * See docs/platform/resumable-uploads.md "Client side".
 */

import * as Sentry from "@sentry/nextjs";
import type { AttachmentCategory } from "@/lib/enum-metadata";
import { armSentinel, disarmSentinel, getTabId, journal, readJournalTail } from "./black-box";
import { putItem, getItem, deleteItem, listItems } from "./db";
import type {
  ImageMetadataInput,
  UploadAttempt,
  UploadCompleteResponse,
  UploadEvent,
  UploadEventListener,
  UploadInitResponse,
  UploadProbeResponse,
  UploadQueueItem,
  UploadScope,
  UploadTraceEvent,
} from "./types";

import { CLIENT_CHUNK_SIZE } from "./constants";

/** Breadcrumb classification for `log()`:
 *  - `"transition"` (default) — a state change worth keeping in Sentry's
 *    rolling buffer (`runner.lock-*`, `bgfetch.start`, `bgfetch.winner`,
 *    `broadcast.sibling-cleanup`, `reconcile.gone`, etc.). Mirrors to
 *    Sentry at `level: "info"`; logs at `console.info`.
 *  - `"tick"` — high-frequency heartbeat (`bgfetch.poll` at 1Hz,
 *    `inpage.chunk` per-chunk). **Console-only — not mirrored to
 *    Sentry.** The 100-event rolling buffer is count-based regardless
 *    of breadcrumb level, so mirroring ticks (even at `debug`) would
 *    evict transitions on long uploads. Logs at `console.debug` so
 *    production browsers filter them out of the default level.
 *  - `"off"` — skip the breadcrumb mirror entirely. Console-only log
 *    (rare; reserved for noise that has no diagnostic value).
 */
type LogClass = "transition" | "tick" | "off";

/** Diagnostic logger — `[uploads]`-prefixed so it's easy to filter in
 *  the browser console / Chrome remote devtools, AND mirrored to
 *  Sentry's persistent breadcrumb trail so the eventual
 *  `captureException` event carries the full state-transition history.
 *  Breadcrumbs live on the global scope (no `withScope` wrapping the
 *  runner) so they persist across `processOne` passes. Per-call
 *  classification keeps high-frequency heartbeats out of the buffer's
 *  way — see `LogClass`. */
const LOG_T0 = Date.now();
function log(event: string, data?: Record<string, unknown>, cls: LogClass = "transition") {
  if (typeof console !== "undefined") {
    // Tick events fire at 1Hz (bgfetch.poll) or per-chunk (inpage.chunk)
    // — `console.debug` keeps them out of production's default level
    // and avoids flooding remote-debugger sessions on long uploads.
    // Transitions stay at `console.info` so the operator-visible
    // [uploads] timeline is still readable in default console output.
    const fn = cls === "tick" ? console.debug : console.info;
    fn(`[uploads] ${event}`, { t: Date.now() - LOG_T0, ...(data ?? {}) });
  }
  // Black-box journal — the crash-surviving mirror of this trail
  // (Sentry breadcrumbs die with the renderer; localStorage doesn't).
  // Transitions only: ticks would churn the ring buffer (1Hz
  // `bgfetch.poll`; `inpage.chunk` already lands per-chunk via
  // `emitForRow`'s `emit.uploading` journal entry), and `off` is
  // declared no-diagnostic-value noise.
  if (cls === "transition") journal(event, data);
  if (cls === "off" || cls === "tick") return;
  // Sentry mirror is transitions-only. Ticks would occupy slots in
  // the default 100-event breadcrumb buffer regardless of level —
  // `debug`-level entries are still counted — so a long upload with
  // 1Hz polls would evict the meaningful transitions. Skipping the
  // mirror outright is simpler and more reliable than configuring a
  // `beforeBreadcrumb` filter at SDK init.
  Sentry.addBreadcrumb({
    category: "upload",
    level: "info",
    message: event,
    data,
  });
}

/** Attempts only count when a pass makes NO progress — see
 *  `resolveFailureOutcome`. Seven zero-progress passes with the
 *  ladder below ≈ 2 minutes of runway. The old 31-second ladder
 *  (5 × 1-16s) was tuned for server blips and was far too sensitive
 *  to the connectivity transitions field phones actually live
 *  through — screen lock mid-upload, the sticky-WiFi window during a
 *  distant WiFi→LTE handoff — where every fetch aborts fast and the
 *  counter burns out in under a minute (observed 2026-06-11: all
 *  five attempts consumed in 52s, the LAST pass landing a chunk
 *  before terminal-failing on the next). */
const MAX_ATTEMPTS = 7;
const BACKOFF_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 60_000];

/** Decide the persisted attempt counter + status after a failed pass.
 *
 *  - Terminal errors jump straight to MAX (re-running gets the same
 *    answer) — unchanged.
 *  - A pass that uploaded ≥1 new chunk RESETS the counter: progress
 *    proves the link works intermittently, and the resume probe makes
 *    retries cheap (landed chunks never re-upload). Only consecutive
 *    zero-progress passes walk toward `failed` — a pass that moved
 *    the upload forward must never be the one that kills it.
 *  - Zero-progress transient failures increment as before.
 *
 *  Pure for testability. `attempts` is the persisted counter driving
 *  both the status flip and the backoff index; the journal's `passN`
 *  is tracked separately by the caller (see processOne's catch). */
export function resolveFailureOutcome(input: {
  prevAttempts: number;
  isTerminal: boolean;
  progressed: boolean;
}): { attempts: number; status: "pending" | "failed" } {
  if (input.isTerminal) return { attempts: MAX_ATTEMPTS, status: "failed" };
  const attempts = input.progressed ? 0 : input.prevAttempts + 1;
  return { attempts, status: attempts >= MAX_ATTEMPTS ? "failed" : "pending" };
}

/** Thrown by the upload helpers (`doInit`, `doProbe`, etc.) when the
 *  server's response indicates a permanent failure — invalid
 *  category, removed draft, expired session, etc. `processOne`'s
 *  catch maps it straight to `attempts = MAX_ATTEMPTS` so the row
 *  fails immediately instead of churning five attempts on a
 *  permanently bad request. Wraps the original message so the UI
 *  surface stays informative. */
class TerminalUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TerminalUploadError";
  }
}

/** Thrown when an upload step gets a 401 — the session expired (or
 *  the cookie was evicted; iOS standalone PWAs do this aggressively
 *  on long field shifts). NOT a terminal failure: the uploaded
 *  chunks are durable server-side and the file Blob is durable in
 *  IDB, so burning the upload would throw away recoverable work.
 *  `processOne`'s catch parks the row as `pending_auth`;
 *  the runner unparks it once a session probe succeeds. */
class AuthRequiredUploadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthRequiredUploadError";
  }
}

/** Classify a failed upload-API response purely by status — each upload
 *  status carries exactly one meaning, so no response-body inspection is
 *  needed (no ProblemDetails-type disambiguation):
 *  - `auth` (401): session cookie died mid-shift — park, don't burn.
 *  - `transient`:
 *      • 5xx / 408 / 429 — backoff ladder.
 *      • 408 also = a truncated/incomplete chunk body (network reset) — resend.
 *      • 409 = upload incomplete (chunks still missing) — conflict with the
 *        resource's current state that's resolvable by re-uploading the
 *        missing chunks and re-completing (the textbook 409). Resume.
 *  - `terminal` (remaining 4xx incl. 403, 404, 410): re-running gets the same
 *    answer. 410 Gone = session expired / target gone (the upload is lost —
 *    fail and keep the operator's file for a manual re-upload); 404 = no
 *    session and no idempotent attachment. There is no silent "already done"
 *    branch anymore: a finalize-race loser gets a 200 with the REAL attachment
 *    (looked up by uploadId), so doComplete never needs to special-case it. */
export function classifyUploadFailure(status: number): "auth" | "transient" | "terminal" {
  if (status === 401) return "auth";
  if (status >= 500) return "transient";
  if (status === 408 || status === 429) return "transient";
  if (status === 409) return "transient";
  return status >= 400 ? "terminal" : "transient";
}

/** Throw the right error class for a failed upload-API response. */
function throwUploadError(status: number, msg: string): never {
  const kind = classifyUploadFailure(status);
  if (kind === "auth") throw new AuthRequiredUploadError(msg);
  if (kind === "terminal") throw new TerminalUploadError(msg);
  throw new Error(msg);
}

/** How long `bgReg.uploaded` may stagnate before the watchdog declares
 *  the Background Fetch stuck and falls back to the in-page chunk
 *  loop. Generous enough to ride out a slow LTE chunk on a 1 MB chunk
 *  size; short enough that a wedged BG Fetch (Pixel battery
 *  optimization mid-flight, OS-killed without a `backgroundfetchfail`
 *  event) doesn't leave the operator staring at a frozen progress bar
 *  for 30 minutes. */
const BG_FETCH_STUCK_TIMEOUT_MS = 60_000;

/** If a poll tick fires after a gap much larger than the 1Hz interval,
 *  the tab was suspended (iOS Safari backgrounding, screen lock, OS
 *  app-switch) and `setTimeout` paused. `Date.now()` kept advancing
 *  in wall-clock, so a naive `Date.now() - lastProgressAt` measure
 *  would (incorrectly) trip the stuck watchdog even though BG Fetch
 *  may have continued progressing in its own process — or, at worst,
 *  paused for the same duration as the watchdog. Treat this as
 *  suspension recovery: reset the baseline so BG Fetch gets a fresh
 *  60s window of awake-time to demonstrate progress before we
 *  declare stuck. Normal poll jitter is well under 2s; 5s is the
 *  safe floor that doesn't false-positive on hidden-tab throttling. */
const POLL_SUSPENSION_GAP_MS = 5_000;

/** Thrown by the BG Fetch poll watchdog when `bgReg.uploaded` hasn't
 *  advanced within `BG_FETCH_STUCK_TIMEOUT_MS`. `runViaBackgroundFetch`
 *  catches it, calls `bgReg.abort()`, and rethrows so `processOne` can
 *  flag the row and fall through to the in-page chunk loop. */
class BackgroundFetchStuckError extends Error {
  constructor() {
    super("background fetch stuck — falling back to in-page chunk loop");
    this.name = "BackgroundFetchStuckError";
  }
}

/** Uploads the page itself is currently aborting (stuck-watchdog
 *  recovery, reattach-session-gone re-init) — entries are added
 *  before `bgReg.abort()` and consumed by `markSiblingRowFailed`
 *  when the SW's `backgroundfetchabort` event broadcasts.
 *
 *  Without this set, every page-initiated abort triggers the
 *  cross-tab cleanup path on its OWN tab: the row gets terminal-
 *  failed with `attempts: MAX_ATTEMPTS`, a spurious
 *  `upload.failed.sw-broadcast` Sentry event fires, and the UI
 *  briefly flips to "failed" — all while the runner is actually
 *  recovering via the in-page chunk loop one stack frame down.
 *  Cross-tab cleanup for OTHER tabs (which didn't initiate the
 *  abort and don't have the id in their copy of this set) still
 *  fires normally. */
const expectedAbortIds = new Set<string>();

const listeners = new Set<UploadEventListener>();
let runnerPromise: Promise<void> | null = null;

/**
 * Cross-context message bus used by Background Fetch. Both the page
 * and the service worker write completion / failure messages here:
 *
 *   - Page wins (alive when BG fetch finishes): page POSTs /complete,
 *     broadcasts the result so the SW's redundant POST returns 410.
 *   - SW wins (page died mid-fetch): SW POSTs /complete, broadcasts
 *     the result so any client that reopens later sees it.
 *
 * The 5s wait in `awaitBroadcastedComplete` covers the race window
 * where the page's /complete returns 410 but the SW hasn't yet posted
 * its broadcast.
 */
type UploadBroadcast =
  | { type: "complete"; uploadId: string; attachment: UploadCompleteResponse }
  | {
      type: "failed";
      uploadId: string;
      error: string;
      /** HTTP status behind the failure when the SW could read one
       *  off the registration records / the /complete response.
       *  Lets the page-side handler park 401s instead of terminal-
       *  failing them. Mirrors sw.ts's copy of this type. */
      status?: number;
    };

const broadcastChannel: BroadcastChannel | null =
  typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("pipetree-uploads");

// Multiple concurrent awaiters per uploadId. `runViaBackgroundFetch`
// arms one for the 30-min broadcast race AND a second 5s fallback
// once the page-side /complete returns 404/410. A Map<uploadId,
// single-callback> dropped one of them on overwrite, which is why
// the SW's broadcast occasionally landed in nowhere and the upload
// finished with `attachment: undefined`.
const broadcastWaiters = new Map<string, Set<(msg: UploadBroadcast) => void>>();

if (broadcastChannel) {
  broadcastChannel.addEventListener("message", (event: MessageEvent<UploadBroadcast>) => {
    // Cross-tab cleanup. IDB is shared per-origin: if Tab A finishes
    // an upload, Tab B's queue row points at the same uploadId and
    // would otherwise keep retrying (chunk PUT → 410, probe → 404 →
    // re-init from byte zero, re-uploading the file). When ANY tab
    // sees a "complete" broadcast, find the sibling local row and
    // emit + delete it so consumers in this tab see the same final
    // state as the tab that drove the upload.
    if (event.data.type === "complete") {
      void cleanupSiblingRow(event.data.uploadId, event.data.attachment);
    } else if (event.data.type === "failed") {
      void markSiblingRowFailed(event.data.uploadId, event.data.error, event.data.status);
    }

    const waiters = broadcastWaiters.get(event.data.uploadId);
    if (!waiters) return;
    // Clone before iterating — each waiter removes itself from the set.
    for (const w of [...waiters]) w(event.data);
  });
}

async function cleanupSiblingRow(uploadId: string, attachment: UploadCompleteResponse) {
  const items = await listItems();
  const sibling = items.find((i) => i.uploadId === uploadId);
  if (!sibling) return;
  log("broadcast.sibling-cleanup", { uploadId, localId: sibling.localId });
  await deleteItem(sibling.localId);
  emitForRow(sibling, { status: "complete", progress: 1, attachment });
  // The SW just finished an upload this page wasn't driving (its
  // chain step, or a registration from a prior page life). If more
  // rows are queued and this page is the visible one, advancing the
  // queue is OUR job — the SW's chain step deliberately defers to
  // visible clients. Idempotent no-op when the runner is active.
  kick();
}

/** An SW "failed" broadcast is an ENGINE failure, not an upload
 *  failure. The old handler terminal-failed the row
 *  at MAX_ATTEMPTS — that single line is what burned every upload
 *  whose BG Fetch hit network weather (Apache aborting truncated
 *  bodies reads as `bad-status` to Chromium, which correctly treats
 *  an answered 4xx as final for the REGISTRATION — but the upload
 *  has a supervisor with a probe and a ladder for exactly this).
 *  New semantics: requeue the row as `pending` and kick. The runner's
 *  own pass accounting (`resolveFailureOutcome`, progress-aware)
 *  governs if/when the upload ever truly fails; if this tab's runner
 *  was mid-race on this row, its catch performs the accounting and
 *  this write is harmlessly superseded. Engine-failure telemetry
 *  stays on the SW side (`sw.bgfetch.fail`, with HTTP statuses). */
async function markSiblingRowFailed(uploadId: string, error: string, httpStatus?: number) {
  // Expected-abort gate: if THIS tab is the one that called
  // `bgReg.abort()` (stuck-watchdog recovery or reattach-session-gone
  // re-init), the SW's broadcast is our own abort coming back at us.
  // The runner is mid-recovery one stack frame down — requeueing here
  // would clobber that. Other tabs that didn't initiate the abort
  // don't have the id in their copy of the set and fall through.
  if (expectedAbortIds.has(uploadId)) {
    expectedAbortIds.delete(uploadId);
    log("broadcast.sibling-failed.expected-abort", { uploadId, error });
    return;
  }
  const items = await listItems();
  const sibling = items.find((i) => i.uploadId === uploadId && i.status !== "failed");
  if (!sibling) return;

  // 401 from the SW's side (chunk PUT or /complete rejected mid-BG-
  // Fetch) is the same auth-expiry case the in-runner path parks —
  // the chunks that landed are durable, so park instead of burning
  // the row. The SW reads the status off the registration
  // records / the /complete response and ships it on the broadcast.
  if (httpStatus !== undefined && classifyUploadFailure(httpStatus) === "auth") {
    await parkRowForAuth(sibling, error, "sw-broadcast");
    return;
  }

  log("broadcast.sibling-engine-failed", { uploadId, localId: sibling.localId, error });
  try {
    await update(sibling.localId, {
      status: "pending",
      lastError: error,
      updatedAt: Date.now(),
      // The registration is KNOWN dead (this broadcast is its fail
      // event) and the SW did not finalize. Leaving the flag true
      // would make a later probe-404 (session GC'd/expired) read as
      // "completed elsewhere" and wrongly DELETE the row instead of
      // re-initing it.
      backgroundFetchRegistered: false,
    });
  } catch {
    // IDB hiccup — the kick below still re-drives; the runner's own
    // pass re-reads authoritative state.
  }
  emitForRow(sibling, { status: "pending", progress: 0, error });
  kick();
}

/** Park a row as `pending_auth` — the session expired mid-upload.
 *  Shared by the in-runner catch and the SW-broadcast handler.
 *  Deliberately NOT a failure: attempts aren't bumped, no attempt-log
 *  entry is written (parks aren't passes), and the Sentry capture is
 *  a warning, not an error — the row resumes automatically once the
 *  runner's session probe succeeds (see `runLoop`). */
async function parkRowForAuth(
  row: UploadQueueItem,
  error: string,
  source: "runner" | "sw-broadcast",
): Promise<void> {
  log("runner.auth-park", { localId: row.localId, source });
  await traceEvent(row.localId, "auth-park", { source });
  // try/catch for the same reason as the other IDB writes on failure
  // paths: prefer "operator sees the parked status + Sentry sees the
  // event" over an exception masking the state change.
  try {
    await update(row.localId, {
      status: "pending_auth",
      lastError: error,
      updatedAt: Date.now(),
    });
  } catch {
    // IDB is in a bad state. Fall through to capture + emit.
  }
  Sentry.captureMessage("upload.auth-parked", {
    level: "warning",
    tags: tagsForRow(row, source, "auth-parked"),
    contexts: {
      upload: uploadContextFor(row, row.attempts, false),
      uploadEnvironment: uploadEnvironment(),
    },
    extra: { reason: error },
  });
  emitForRow(row, { status: "pending_auth", progress: 0, error });
}

/** Probe whether the browser currently holds a valid session. Used
 *  to decide when parked `pending_auth` rows can resume — cheap GET
 *  against a session-gated endpoint; only called when parked rows
 *  exist. Network errors read as "not yet" (stay parked; the next
 *  kick re-probes). */
async function sessionIsValid(): Promise<boolean> {
  try {
    const res = await fetch("/api/profile", { credentials: "same-origin" });
    return res.ok;
  } catch {
    return false;
  }
}

/** Build the Sentry `tags` payload for a row — shared by every
 *  upload capture site: the in-runner terminal capture, the
 *  SW-broadcast failure capture, and the non-terminal captures
 *  (auth-park, frozen-resume). Tags appear in Sentry's UI as
 *  filterable facets, so we use them for the identity bits
 *  (`upload.id`, `upload.scope`, etc.); the bulk of the row state
 *  lives in `contexts.upload` instead. `terminalKind` names the
 *  capture kind — terminal failure modes (max-attempts,
 *  terminal-4xx, SW-broadcast) AND recoverable states (auth-parked,
 *  frozen-resume) — so the dashboard splits on one facet. */
function tagsForRow(
  row: Pick<UploadQueueItem, "localId" | "scope" | "uploadId" | "scopeId">,
  source: "runner" | "sw-broadcast",
  terminalKind:
    "max-attempts" | "terminal-error" | "sw-broadcast" | "auth-parked" | "frozen-resume",
): Record<string, string> {
  const tags: Record<string, string> = {
    "upload.id": row.localId,
    "upload.scope": row.scope,
    "upload.source": source,
    "upload.terminalKind": terminalKind,
  };
  if (row.uploadId !== null) tags["upload.serverId"] = row.uploadId;
  if (row.scopeId !== null) tags["upload.scopeId"] = String(row.scopeId);
  return tags;
}

/** Snapshot of browser capabilities + runtime state at the moment of
 *  capture. Replayability bait — given a Sentry event, you want to
 *  know whether BG Fetch was even available, whether the page was
 *  visible / online when the failure happened, etc. */
function uploadEnvironment(): Record<string, unknown> {
  return {
    online: typeof navigator !== "undefined" ? navigator.onLine : null,
    hasBackgroundFetch:
      typeof ServiceWorkerRegistration !== "undefined" &&
      "backgroundFetch" in ServiceWorkerRegistration.prototype,
    hasWebLocks: typeof navigator !== "undefined" && "locks" in navigator,
    visibilityState: typeof document !== "undefined" ? document.visibilityState : null,
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : null,
  };
}

/** Build the structured Sentry `contexts.upload` payload for a row —
 *  full state at the moment of capture (uploadId, chunk progress,
 *  attempts, file shape). Same shape used by both capture sites so
 *  the Sentry dashboard sees consistent extras. */
function uploadContextFor(
  row: UploadQueueItem,
  attempts: number,
  isTerminal: boolean,
): Record<string, unknown> {
  return {
    localId: row.localId,
    uploadId: row.uploadId ?? undefined,
    scope: row.scope,
    scopeId: row.scopeId,
    submissionId: row.submissionId,
    fileSize: row.fileSize,
    fileType: row.fileType,
    chunkSize: row.chunkSize,
    totalChunks: row.totalChunks,
    chunksUploaded: row.chunksUploaded.length,
    attempts,
    isTerminal,
  };
}

function awaitBroadcastedComplete(
  uploadId: string,
  timeoutMs: number,
): Promise<UploadBroadcast | null> {
  if (!broadcastChannel) return Promise.resolve(null);
  return new Promise((resolve) => {
    const detach = (set: Set<(msg: UploadBroadcast) => void>, callback: typeof waiter) => {
      set.delete(callback);
      if (set.size === 0) broadcastWaiters.delete(uploadId);
    };
    const timer = setTimeout(() => {
      const set = broadcastWaiters.get(uploadId);
      if (set) detach(set, waiter);
      resolve(null);
    }, timeoutMs);
    const waiter = (msg: UploadBroadcast) => {
      clearTimeout(timer);
      const set = broadcastWaiters.get(uploadId);
      if (set) detach(set, waiter);
      resolve(msg);
    };
    let set = broadcastWaiters.get(uploadId);
    if (!set) {
      set = new Set();
      broadcastWaiters.set(uploadId, set);
    }
    set.add(waiter);
  });
}

export function subscribe(fn: UploadEventListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function emit(e: UploadEvent) {
  for (const fn of listeners) {
    try {
      fn(e);
    } catch (err) {
      console.error("[uploads.queue] listener threw:", err);
    }
  }
}

/** Clamp an `uploading` fraction to the row's high-water mark so the
 *  progress bar never jumps backward.
 *
 *  Progress is monotonic within a single upload's forward arc, but the
 *  underlying counters are not: two mechanisms drive the same row — the
 *  page-runner chunk PUTs and the SW Background Fetch byte counter
 *  (`bgReg.uploaded`) — and Android suspend/resume can make
 *  `bgReg.uploaded` momentarily report a stale-low value, while the
 *  page-runner ⇄ SW race can emit a late, lower `uploading` fraction
 *  even after `completing`. Either reads as the bar bouncing.
 *
 *  Returns the value to emit and the next high-water (`null` = forget
 *  the mark). `uploading` and its `completing` tail are the forward arc:
 *  both clamp up and keep the mark — so a late, lower `uploading` after
 *  `completing` stays clamped, and `completing` itself raises the mark
 *  to 100% even if the final `uploading` tick never landed exactly at 1.
 *  `pending` (a retry of the same `localId`), `failed`, `cancelled`, and
 *  `complete` all leave the arc and reset, so a retry restarts the bar
 *  from 0. Pure so the reset nuance is unit-testable without the
 *  IDB/fetch lifecycle. */
export function clampUploadProgress(
  highWater: number | undefined,
  status: UploadEvent["status"],
  progress: number,
): { progress: number; highWater: number | null } {
  if (status === "uploading" || status === "completing") {
    const next = Math.max(highWater ?? 0, progress);
    return { progress: next, highWater: next };
  }
  return { progress, highWater: null };
}

/** Per-row progress high-water mark feeding `clampUploadProgress`. */
const progressHighWater = new Map<string, number>();

/** Build + dispatch an UploadEvent from a row. Carries the row's
 *  `submissionId` / `scope` / `scopeId` onto the event so consumers
 *  filter by payload (no IDB roundtrip). Required because the prior
 *  matched-set heuristic in `useUploadStatusForScope` lost completion
 *  events when the SW's `complete` broadcast arrived before the
 *  listener's first refresh had populated the set. */
function emitForRow(
  row: Pick<UploadQueueItem, "localId" | "submissionId" | "scope" | "scopeId">,
  rest: Omit<UploadEvent, "localId" | "submissionId" | "scope" | "scopeId">,
) {
  const clamped = clampUploadProgress(
    progressHighWater.get(row.localId),
    rest.status,
    rest.progress,
  );
  if (clamped.highWater === null) progressHighWater.delete(row.localId);
  else progressHighWater.set(row.localId, clamped.highWater);
  // Black-box journal: status emissions are the operator-visible
  // timeline — exactly what we want as the last entries before a
  // renderer kill. Progress quantized to 1% so the entry stays tiny.
  journal(`emit.${rest.status}`, {
    id: row.localId.slice(0, 8),
    p: Math.round(clamped.progress * 100),
  });
  emit({
    localId: row.localId,
    submissionId: row.submissionId,
    scope: row.scope,
    scopeId: row.scopeId,
    ...rest,
    progress: clamped.progress,
  });
}

export interface EnqueueInput {
  submissionId: number;
  scope: UploadScope;
  scopeId: number | null;
  category: AttachmentCategory;
  caption: string | null;
  imageMetadata: ImageMetadataInput | null;
  file: File;
}

/** Generate a stable client-only id. Used by the form to pin the
 *  optimistic placeholder while the upload runs. */
export function newLocalId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `local-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Convenience — enqueue + await the eventual completion via a one-shot
 * subscriber. The promise resolves with the completed `Attachment`
 * record (or `null` if the upload finished but the page lost the
 * attachment payload along the way), and rejects on `failed` /
 * `cancelled`. Per-chunk `onProgress` lets the caller drive a UI
 * progress bar with the same fraction the subscribe layer emits to
 * the global listeners.
 *
 * Why null is a real outcome: when the SW finalizes a Background
 * Fetch upload and broadcasts the attachment, the page-side runner
 * either picks up the broadcast (gets the attachment) or times out
 * (5s window) and emits `complete` with no attachment. The upload
 * IS done — server has the row, an upcoming change-stream poll or
 * parent re-fetch will surface it — but THIS promise has nothing
 * concrete to hand back. Resolving with null lets the caller's
 * optimistic-pending-row lifecycle finish (the row clears) instead
 * of hanging forever waiting for an attachment that never arrives
 * through this channel.
 *
 * Use this from inline modal flows (EntryAttachments, AttachmentsStep)
 * where the operator is staring at the upload. Resumability still
 * applies — if the page backgrounds and unmounts mid-upload, the
 * runner picks up on next mount and the new attachment surfaces via
 * the next page GET, even though THIS promise is gone with the
 * unmounted component.
 */
export async function uploadAndAwait(
  input: EnqueueInput,
  onProgress?: (fraction: number) => void,
): Promise<UploadCompleteResponse | null> {
  const localId = await enqueue(input);
  return new Promise((resolve, reject) => {
    const off = subscribe((event) => {
      if (event.localId !== localId) return;
      if (event.status === "uploading") onProgress?.(event.progress);
      if (event.status === "complete") {
        off();
        resolve(event.attachment ?? null);
      }
      if (event.status === "failed") {
        off();
        reject(new Error(event.error ?? "Upload failed"));
      }
      if (event.status === "pending_auth") {
        // Auth expired mid-upload. Reject so the modal the operator is
        // staring at shows an actionable message instead of spinning
        // forever — but the IDB row survives parked, and the runner
        // resumes it automatically after re-login. The eventual
        // attachment surfaces via `useUploadStatusForScope`'s
        // onComplete / the next page GET, same as the backgrounded-
        // mid-upload case described above.
        off();
        reject(new Error("Session expired — sign in again and the upload will resume"));
      }
      if (event.status === "cancelled") {
        off();
        reject(new Error("Upload cancelled"));
      }
    });
  });
}

/** Enqueue a file for resumable upload. Returns the localId — the
 *  caller renders an optimistic placeholder keyed by it, then swaps
 *  to the real `Attachment` record when an `UploadEvent` with
 *  `status === "complete"` arrives for this localId. */
export async function enqueue(input: EnqueueInput): Promise<string> {
  // Reject zero-byte files at the boundary. The server's /init schema
  // requires fileSize > 0, so a zero-byte enqueue would fail with a
  // 400 → terminal error → "failed" row in the queue with a confusing
  // message. Catch it here with a clear reason instead.
  if (input.file.size === 0) {
    throw new Error(`Empty file (${input.file.name || "upload"})`);
  }

  const localId = newLocalId();
  const now = Date.now();
  const item: UploadQueueItem = {
    localId,
    uploadId: null,
    submissionId: input.submissionId,
    scope: input.scope,
    scopeId: input.scopeId,
    category: input.category,
    caption: input.caption,
    imageMetadata: input.imageMetadata,
    file: input.file,
    fileName: input.file.name || "upload",
    fileSize: input.file.size,
    fileType: input.file.type || "application/octet-stream",
    chunkSize: null,
    totalChunks: null,
    chunksUploaded: [],
    status: "pending",
    attempts: 0,
    lastError: null,
    attachmentId: null,
    backgroundFetchRegistered: false,
    backgroundFetchAbandoned: false,
    attemptLog: [],
    trace: [{ t: now, e: "enqueue", d: { size: input.file.size, type: input.file.type } }],
    createdAt: now,
    updatedAt: now,
  };
  try {
    await putItem(item);
  } catch (err) {
    // Quota-exhausted or other IDB failure. Without this catch +
    // explicit error class, `enqueue` would silently swallow the
    // failure (the file Blob plus all queued metadata can blow past
    // the IDB origin quota — typically when many large files have
    // accumulated as failed rows). Surface the dedicated message so
    // callers can prompt the operator to free space / dismiss
    // failed uploads instead of getting a confused "Upload failed".
    const name = (err as { name?: string } | null)?.name;
    if (name === "QuotaExceededError" || name === "QuotaExceededError_") {
      throw new Error("Upload storage is full. Dismiss failed uploads and try again.");
    }
    throw err;
  }
  emitForRow(item, { status: "pending", progress: 0 });
  kick();
  return localId;
}

/** Best-effort abort of an in-flight Background Fetch registration for
 *  `uploadId`. Without this, cancelling a BG-Fetch upload tears down the
 *  local row + server session but leaves the browser-driven fetch
 *  running: it keeps PUT-ing chunks to a now-deleted session (wasted
 *  bandwidth, a lingering "Uploading…" OS notification) and eventually
 *  dies with `bad-status` → `backgroundfetchfail`, firing a spurious
 *  `sw.bgfetch.fail` Sentry warning for a deliberate cancel. Aborting
 *  routes through `backgroundfetchabort` (no Sentry) instead.
 *
 *  Tags the abort via `expectedAbortIds` BEFORE calling `abort()` — same
 *  as the stuck-watchdog / reattach-session-gone paths — so the SW's
 *  `backgroundfetchabort` broadcast, which can race the `deleteItem` in
 *  `cancel`, isn't mishandled as a real failure by `markSiblingRowFailed`. */
async function abortBackgroundFetch(uploadId: string): Promise<void> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || !("backgroundFetch" in reg)) return;
    const bgReg = await reg.backgroundFetch.get(uploadId);
    if (!bgReg) return;
    // Tag BEFORE abort so the `backgroundfetchabort` broadcast — which
    // can race the `deleteItem` in `cancel` — is recognized as ours.
    expectedAbortIds.add(uploadId);
    // `abort()` resolves false when the registration already reached a
    // terminal state: no `backgroundfetchabort` fires to consume the
    // tag, so drop it (else it lingers and could swallow an unrelated
    // later broadcast for a reused id).
    const aborted = await bgReg.abort();
    if (!aborted) expectedAbortIds.delete(uploadId);
  } catch {
    // abort() threw (already terminated) / API unavailable — drop the
    // tag we optimistically added; Set.delete no-ops if it never landed.
    expectedAbortIds.delete(uploadId);
  }
}

/** Cancel a queued or in-flight upload. Aborts any in-flight Background
 *  Fetch, best-effort server cancel (DELETE) when an uploadId exists,
 *  and always removes the local row. */
export async function cancel(localId: string): Promise<void> {
  const item = await getItem(localId);
  if (!item) return;
  if (item.uploadId) {
    // Abort any BG Fetch first so it stops PUT-ing chunks to the session
    // we're about to delete. Unconditional (not gated on the
    // `backgroundFetchRegistered` IDB flag): there's a window in
    // `runViaBackgroundFetch` between `.fetch()` registering and the
    // flag being persisted where a fast cancel would otherwise skip the
    // abort. The helper already no-ops when no registration exists.
    await abortBackgroundFetch(item.uploadId);
    try {
      await fetch(`/api/attachments/sessions/${item.uploadId}`, { method: "DELETE" });
    } catch {
      // Server cleanup is best-effort; the GC sweep covers stragglers.
    }
  }
  await deleteItem(localId);
  emitForRow(item, { status: "cancelled", progress: 0 });
}

/** Discard a row without trying to talk to the server. UI dismissal
 *  affordance for the failed-row pile-up case — operator clicks
 *  "discard" on a permanently-failed upload to free the IDB slot.
 *  Distinct from `cancel` (which DELETEs the server session) because
 *  failed-max rows usually never reached `init` or already had their
 *  session swept; we don't want to gate on a network round-trip. */
export async function discard(localId: string): Promise<void> {
  const item = await getItem(localId);
  if (!item) return;
  await deleteItem(localId);
  emitForRow(item, { status: "cancelled", progress: 0 });
}

/** Re-scan IDB for any non-`complete` rows and start the runner.
 *  Idempotent — multiple kicks while the runner is already mid-loop
 *  collapse to one pass. */
export function kick(): void {
  if (runnerPromise) return;
  runnerPromise = run().finally(() => {
    runnerPromise = null;
  });
}

/**
 * Probe the server for in-flight BG-Fetch rows and clean up the
 * ones whose session is already gone. Independent of the in-page
 * runner — this is the safety net for the "SW finalized server-side
 * but the page never got a `complete` event" case.
 *
 * Why this exists: BG Fetch hands chunk PUTs to the browser, the SW
 * receives `backgroundfetchsuccess`, the SW POSTs `/complete`, the
 * SW broadcasts on `pipetree-uploads`. Each link is best-effort:
 *
 *   - The page may be frozen (Chrome Android backfills, BFCache)
 *     when the SW broadcasts; the BroadcastChannel message can be
 *     dropped or arrive late.
 *   - The page-side runner may be hung in `Promise.race` waiting on
 *     a broadcast that never arrives, with `bgReg.result` not
 *     transitioning to "success" reliably on Android Chromium.
 *   - The 60s `bgReg.uploaded`-stagnation watchdog only fires when
 *     uploaded bytes stop advancing; if the registration reports a
 *     final progress event and then sits at `uploaded === uploadTotal`
 *     forever, the watchdog still works but only after the timeout.
 *
 * The cleanup paths (`processOne` step-5 and `cleanupSiblingRow`)
 * BOTH live in the page-side JS realm. If neither runs, the IDB row
 * stays alive forever and the placeholder in the UI never clears.
 *
 * Reconciliation closes the gap by treating the SERVER as the
 * authority on session state. We probe `/api/attachments/sessions/{uploadId}`
 * for any row that COULD plausibly have been finalized server-side
 * but where the page wouldn't know: rows that are either
 * `backgroundFetchRegistered: true` (SW could have called /complete)
 * OR `status: "completing"` (page-side runner reached step 4 and
 * either succeeded server-side or got 410'd by an SW racer; either
 * way the IDB hint says we got that far).
 *
 * If the server says 404/410 for either case, the session is gone —
 * the IDB row is orphaned and we emit `complete` on its behalf so
 * UI consumers' optimistic-pending state can clear.
 *
 * Safe to call concurrently with the runner: `deleteItem` is
 * idempotent and the listener side dedupes via its `matched` set.
 *
 * Triggers (see `upload-resume.tsx`): mount, visibility-change →
 * visible, online. Same triggers as `kick()`.
 */
export async function reconcileGoneSessions(): Promise<void> {
  const items = await listItems();
  const candidates = items.filter(
    (i) => i.uploadId !== null && (i.backgroundFetchRegistered || i.status === "completing"),
  );
  if (candidates.length === 0) return;

  for (const row of candidates) {
    if (row.uploadId === null) continue;
    let res: Response;
    try {
      res = await fetch(`/api/attachments/sessions/${row.uploadId}`, {
        credentials: "same-origin",
      });
    } catch {
      // Network error / offline. Try again on the next trigger.
      continue;
    }
    if (res.status !== 404 && res.status !== 410) {
      // Session still alive server-side, or some other error. Either
      // way the runner is the right finalizer; we don't intervene.
      continue;
    }
    log("reconcile.gone", { uploadId: row.uploadId, localId: row.localId });
    // Idempotent — `await deleteItem` no-ops if the runner already
    // got there. Emit with `attachment: undefined`; consumers'
    // canonical attachment list refreshes via the change-stream poll
    // (or the parent's next server-rendered prop). The emit's role
    // here is purely to clear the in-flight UI placeholder.
    await deleteItem(row.localId);
    emitForRow(row, { status: "complete", progress: 1 });
  }
}

async function run(): Promise<void> {
  // Cross-tab serialization. The IDB queue is shared per-origin;
  // without a coordinator, two open tabs both pick the same row,
  // both POST /init, both PUT chunks, the row's `uploadId` /
  // `chunksUploaded` flips back and forth, and one of the two
  // server sessions orphans. Web Locks (Chromium + Safari + Firefox
  // since 2022) gives us exactly the primitive we need: the request
  // queues at the browser level, the holder runs, and the lock
  // auto-releases when the holding tab closes. Tab B's queued
  // request fires next; B re-reads IDB and picks up wherever A left
  // off (BG Fetch is re-attached via `backgroundFetch.get`).
  if (typeof navigator !== "undefined" && "locks" in navigator) {
    log("runner.lock-request", {});
    await navigator.locks.request("pipetree-uploads-runner", async () => {
      log("runner.lock-acquired", {});
      try {
        await runLoop();
      } finally {
        log("runner.lock-released", {});
      }
    });
    return;
  }
  // Web Locks unavailable (very old / non-browser hosts) — fall back
  // to the unguarded loop. Single-tab works correctly; multi-tab is
  // best-effort.
  await runLoop();
}

/** Failed rows older than this get garbage-collected at runner start.
 *  Without GC, every permanent failure (terminal 4xx, MAX_ATTEMPTS
 *  exhaustion) keeps its full file Blob in IDB forever. Eventually
 *  `putItem` throws `QuotaExceededError` and the next enqueue silently
 *  fails. Seven days lets the operator review failures across a work
 *  week before they drop. */
const FAILED_ROW_TTL_MS = 7 * 24 * 60 * 60 * 1000;

async function gcExpiredFailedRows(): Promise<void> {
  const items = await listItems();
  const cutoff = Date.now() - FAILED_ROW_TTL_MS;
  for (const i of items) {
    if (i.status === "failed" && i.attempts >= MAX_ATTEMPTS && i.updatedAt < cutoff) {
      log("queue.gc-failed", { localId: i.localId, ageMs: Date.now() - i.updatedAt });
      await deleteItem(i.localId);
    }
  }
}

async function runLoop(): Promise<void> {
  await gcExpiredFailedRows();
  // Sentinel discipline: armed exactly while this loop has eligible
  // rows (the window where renderer death loses in-flight work),
  // disarmed when the loop drains or unwinds. Re-armed every pass so
  // the heartbeat + active count stay current through long uploads.
  try {
    for (;;) {
      const items = await listItems();

      // Auth-parked rows resume the moment a session probe succeeds.
      // The probe only fires when parked rows exist (one cheap GET per
      // loop pass, and the loop only runs on kicks — mount, visibility,
      // online — so there's no 30s-retry spin against a dead session,
      // which was the original rationale for treating 401 as terminal).
      const parked = items.filter((i) => i.status === "pending_auth");
      if (parked.length > 0 && (await sessionIsValid())) {
        log("runner.auth-unpark", { count: parked.length });
        for (const row of parked) {
          // Per-row try/catch, same discipline as the other IDB writes
          // on non-happy paths: one bad row must not abort the loop
          // (stranding the remaining parked rows) — and a throw here
          // would propagate out of run() into kick()'s un-awaited
          // runnerPromise as an unhandled rejection.
          try {
            await update(row.localId, {
              status: "pending",
              lastError: null,
              updatedAt: Date.now(),
            });
            await traceEvent(row.localId, "auth-unpark");
            emitForRow(row, { status: "pending", progress: 0 });
          } catch {
            // IDB hiccup on this row — it stays parked; the next
            // pass's probe re-attempts it.
          }
        }
        continue; // re-read; the unparked rows are now eligible
      }

      // Pick the oldest row that isn't already exhausted or parked.
      // The original logic returned at the first failed-max row, which
      // wedged the entire runner whenever any old failed upload sat at
      // the head of the queue — every subsequent enqueue went
      // unprocessed until the user manually cleared IDB. Walk past
      // failed-max rows instead.
      const eligible = items.filter(
        (i) =>
          !(i.status === "failed" && i.attempts >= MAX_ATTEMPTS) && i.status !== "pending_auth",
      );
      const next = eligible.sort((a, b) => a.createdAt - b.createdAt)[0];
      if (!next) return;
      armSentinel(eligible.length);
      const ok = await processOne(next);
      if (!ok) {
        // Backoff before the next pass. If a kick lands during backoff,
        // it will see runnerPromise still active and become a no-op;
        // the in-progress run picks up the next item naturally.
        //
        // Read the PERSISTED counter, not the pre-pass snapshot: a
        // progressed pass just reset attempts to 0 (resolveFailureOutcome),
        // and sleeping on the snapshot's old high rung (up to 60s)
        // would undo exactly the fresh-runway semantics the reset
        // grants. Read-failure falls back to the snapshot.
        const persisted = await getItem(next.localId).catch(() => undefined);
        const attempts = persisted?.attempts ?? next.attempts;
        const delay = BACKOFF_MS[Math.min(attempts, BACKOFF_MS.length - 1)] ?? 16_000;
        await sleep(delay);
      }
    }
  } finally {
    disarmSentinel();
  }
}

/** Engine-capability check — the ONLY gate on the BG Fetch pathway.
 *  The 2026-06-11 kill switch is gone: its premise
 *  ("Chromium ships corrupt chunk bodies") was a misattribution —
 *  the rejected PUTs were Apache aborting connection-truncated
 *  bodies (AH02608) during the operator's lock/WiFi-handoff window,
 *  i.e. network weather, not a browser bug. The real defect was OUR
 *  supervision: `bad-status` terminal-failed the row instead of
 *  retrying the engine. Engine choice is by capability; engine
 *  failures ride the progress-aware ladder and re-register.
 *
 *  Available on Chromium-based browsers (incl. Android Chrome) since
 *  2018; not on Safari/iOS. Uses `getRegistration()` instead of
 *  `.ready` because `.ready` hangs indefinitely when no service
 *  worker has been registered — which is the dev-mode default in
 *  this app (Serwist is disabled in development unless `DEV_SW=1`,
 *  see app/layout.tsx). With `.ready`, every dev-mode upload would
 *  block on the never-resolving promise and progress would sit at
 *  0% forever. */
async function isBackgroundFetchCapable(): Promise<boolean> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return false;
  if (typeof ServiceWorkerRegistration === "undefined") return false;
  if (!("backgroundFetch" in ServiceWorkerRegistration.prototype)) return false;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return reg !== undefined && "backgroundFetch" in reg;
  } catch {
    return false;
  }
}

/** Trace cap — milestones only (decisions, not chunks), so even a
 *  many-retry journey stays small. The /complete wire schema accepts
 *  slightly more so a capped-then-appended trace never 400s. */
export const TRACE_CAP = 60;

/** Append a milestone to a row's e2e trace, enforcing the cap.
 *  Tolerates pre-trace IDB rows (`undefined`). Pure for testability. */
export function appendTraceEvent(
  trace: UploadTraceEvent[] | undefined,
  event: UploadTraceEvent,
  cap: number = TRACE_CAP,
): UploadTraceEvent[] {
  const next = [...(trace ?? []), event];
  return next.length > cap ? next.slice(-cap) : next;
}

/** Persist a trace milestone on a row. Read-append-write; failures
 *  are swallowed — the trace is diagnostics and must never interfere
 *  with the upload itself. */
async function traceEvent(localId: string, e: string, d?: Record<string, unknown>): Promise<void> {
  try {
    const row = await getItem(localId);
    if (!row) return;
    await putItem({
      ...row,
      trace: appendTraceEvent(row.trace, { t: Date.now(), e, ...(d !== undefined ? { d } : {}) }),
    });
  } catch {
    // Diagnostics never throw.
  }
}

/** In-page chunk PUTs land ~seconds apart even on slow LTE, and the
 *  retry backoff caps at 16s — five minutes of no row write while
 *  `uploading` is unambiguously a frozen pathway, not slow network. */
const FROZEN_RESUME_THRESHOLD_MS = 5 * 60_000;

/** Gate for the frozen-resume capture. A row picked up in
 *  `uploading`/`completing` with a stale `updatedAt` was abandoned
 *  mid-flight — the context froze (backgrounded JS) or died, and no
 *  pathway kept the chunks moving. On Android that's the Background
 *  Fetch contract failing (a registered BG Fetch PUTs with the page
 *  frozen); on iOS it's the documented in-page limitation. Only these
 *  two statuses qualify: a stale `pending` row just means the runner
 *  wasn't running (normal closed-app resume), and `failed` /
 *  `pending_auth` have their own capture paths. Pure for testability. */
export function shouldReportFrozenResume(
  status: UploadQueueItem["status"],
  stalledMs: number,
  thresholdMs: number = FROZEN_RESUME_THRESHOLD_MS,
): boolean {
  return (status === "uploading" || status === "completing") && stalledMs > thresholdMs;
}

async function processOne(item: UploadQueueItem): Promise<boolean> {
  // Frozen-resume telemetry: detect BEFORE the status flip
  // below refreshes the row, and before the completing fast-path
  // (a freeze during /complete qualifies too). Warning-level — the
  // upload is resuming, not failing — but it names the exact field
  // scenario "upload sat at N% until the operator looked at the
  // phone," with the evidence needed to tell WHY nothing was driving:
  // BG Fetch unsupported vs sticky-abandoned vs registered-but-wedged.
  const stalledMs = Date.now() - item.updatedAt;
  if (shouldReportFrozenResume(item.status, stalledMs)) {
    await traceEvent(item.localId, "frozen-resume", { stalledMs, status: item.status });
    log("runner.frozen-resume", {
      localId: item.localId,
      stalledMs,
      status: item.status,
      bgRegistered: item.backgroundFetchRegistered,
      bgAbandoned: item.backgroundFetchAbandoned,
    });
    Sentry.captureMessage("upload.frozen-resumed", {
      level: "warning",
      tags: {
        ...tagsForRow(item, "runner", "frozen-resume"),
        bgRegistered: String(item.backgroundFetchRegistered),
        bgAbandoned: String(item.backgroundFetchAbandoned),
        bgSupported: String(await isBackgroundFetchCapable()),
        frozenStatus: item.status,
      },
      contexts: {
        upload: uploadContextFor(item, item.attempts, false),
        uploadEnvironment: uploadEnvironment(),
        uploadJournal: { tail: readJournalTail() },
      },
      extra: {
        stalledMs,
        stalledMinutes: Math.round(stalledMs / 60_000),
      },
    });
  }

  // Resume fast-path: a row in `status: "completing"` means a prior
  // pass reached step 4 (all chunks uploaded, /complete was about
  // to fire or fired). Possible histories:
  //   1. /complete succeeded server-side, response lost (page crashed)
  //   2. /complete in-flight when page died
  //   3. SW won the race and finalized; we got 410
  // For non-BG-Fetch rows, the existing probe path treats 404 as
  // "session vanished, re-init from byte zero" — which would
  // duplicate the upload in case (1). Fast-path: try /complete
  // first. On 201, dispatch and clean up. On 410/404, the session
  // is gone (probably finalized); clean up locally and let the
  // change-stream poll surface the actual Attachment.
  // Per-attempt tracking. Phase + pathway are mutated as the runner
  // progresses through the lifecycle; both are read on the failure
  // path to build the attempt-log entry that lands in the terminal
  // Sentry capture's `contexts.uploadHistory`. In-memory only — if
  // the page crashes mid-pass there's no JS to capture anyway, so
  // persisting these on each transition would buy nothing.
  const passStartedAt = Date.now();
  let phase: UploadAttempt["phase"] = "init";
  let pathway: UploadAttempt["pathway"] = null;

  try {
    // Fast-path: re-drive a row already in `completing` straight through
    // /complete (idempotent — even if a sibling/SW finalized it, the server
    // returns the REAL attachment by uploadId, so `completed` always carries
    // the payload). It lives INSIDE the main try so a terminal/auth failure is
    // handled by the parking / terminal-fail logic in the catch below, instead
    // of being swallowed into a re-init/re-upload (which would undermine the
    // "404/410 are terminal" semantics). Only transient/network falls through
    // to a full re-drive — a 409 "incomplete" needs the probe + chunk re-upload.
    if (item.status === "completing" && item.uploadId !== null) {
      phase = "completing";
      try {
        const completed = await doComplete(item);
        await deleteItem(item.localId);
        emitForRow(item, { status: "complete", progress: 1, attachment: completed });
        broadcastChannel?.postMessage({
          type: "complete",
          uploadId: item.uploadId,
          attachment: completed,
        } satisfies UploadBroadcast);
        return true;
      } catch (fastPathErr) {
        if (
          fastPathErr instanceof AuthRequiredUploadError ||
          fastPathErr instanceof TerminalUploadError
        ) {
          throw fastPathErr;
        }
        // Transient/network — fall through to a full re-drive from
        // authoritative state (re-probe, re-upload missing chunks, re-complete).
        phase = "init";
      }
    }

    await update(item.localId, { status: "uploading", lastError: null });

    // Step 1 — init if we don't already have an uploadId.
    let session = item;
    if (!session.uploadId || session.chunkSize === null || session.totalChunks === null) {
      const inited = await doInit(session);
      session = inited;
    }

    // Step 2 — resume probe (cheap; lets us skip already-uploaded
    // chunks after a reload-mid-upload). The 404 handler reconciles
    // BG-Fetch-already-completed sessions with vanished-and-orphan
    // sessions; see `doProbe`.
    phase = "probe";
    const probeResult = await doProbe(session);
    if (probeResult.kind === "completed-elsewhere") {
      // BG Fetch finished while the page was dead and the SW POSTed /complete
      // (probe 404 + backgroundFetchRegistered ⇒ the SW finalized). Don't
      // guess — /complete is idempotent: it looks the attachment up by
      // uploadId and returns the REAL one (bounded-waiting if the SW is still
      // committing). If the upload was actually lost it throws and the catch
      // fails the row — never a phantom "done" without the payload.
      const completed = await doComplete(session);
      await deleteItem(session.localId);
      emitForRow(session, { status: "complete", progress: 1, attachment: completed });
      broadcastChannel?.postMessage({
        type: "complete",
        uploadId: session.uploadId!,
        attachment: completed,
      } satisfies UploadBroadcast);
      return true;
    }
    const present = new Set(probeResult.received);

    // Step 3 — chunk PUTs. Hand the remaining ones to Background Fetch
    // when supported (Android Chromium), so app-switching mid-upload
    // doesn't pause the upload. iOS / Firefox / non-browser fall
    // through to the in-page sequential loop.
    phase = "chunks";
    const missing: number[] = [];
    for (let n = 0; n < (session.totalChunks ?? 0); n++) {
      if (!present.has(n)) missing.push(n);
    }

    // Engine choice is by CAPABILITY, never by error outcome:
    // BG Fetch is the primary engine on capable browsers
    // (Android Chromium) — browser-owned transfer that survives
    // lock/pocket/tab-death. In-page is the engine for browsers
    // without the capability (iOS, Firefox, desktop) plus the rare
    // row whose BG Fetch *registration API* malfunctioned
    // (`backgroundFetchAbandoned` — API breakage only, never network
    // outcomes). Engine failures (stuck watchdog, bad-status, SW
    // failure broadcast) throw into processOne's catch and ride the
    // same progress-aware ladder as everything else; the next pass
    // probes and re-registers BG Fetch for whatever's still missing.
    let attachment: UploadCompleteResponse | undefined;
    const useBgFetch =
      missing.length > 0 && !session.backgroundFetchAbandoned && (await isBackgroundFetchCapable());
    if (useBgFetch) {
      pathway = "bgfetch";
      await traceEvent(session.localId, "pathway.bgfetch", {
        missing: missing.length,
        have: present.size,
      });
      attachment = await runViaBackgroundFetch(session, missing, present);
    } else {
      pathway = "inpage";
      await traceEvent(session.localId, "pathway.inpage", {
        missing: missing.length,
        have: present.size,
        // Why BG Fetch didn't drive — precedence mirrors the gate.
        bgSkipped:
          missing.length === 0
            ? "no-missing-chunks"
            : session.backgroundFetchAbandoned
              ? "api-broken"
              : "unsupported",
      });
      await runViaInPageChunkLoop(session, missing, present);
    }

    // Step 4 — complete (in-page path) OR confirm BG Fetch already did.
    if (attachment === undefined) {
      phase = "completing";
      await update(session.localId, { status: "completing", updatedAt: Date.now() });
      await traceEvent(session.localId, "completing");
      // Tell listeners we're past chunk PUTs and now waiting on
      // server-side finalize (image variant generation, sharp
      // transcoding, Prisma transaction). Without this the UI is
      // stuck at "uploading 100%" for the multi-second `/complete`
      // window. progress=1 keeps the bar full while the status
      // surface flips to "Finalizing".
      emitForRow(session, { status: "completing", progress: 1 });
      // /complete is idempotent: even if a sibling (SW / another tab) won the
      // finalize race, it returns the REAL attachment (looked up by uploadId),
      // not a silent "done". A genuinely-lost upload throws (410/404) and the
      // catch below handles it — never a phantom completion.
      attachment = await doComplete(session);
      // Tell the SW / sibling tabs the session is finalized server-side.
      broadcastChannel?.postMessage({
        type: "complete",
        uploadId: session.uploadId!,
        attachment,
      } satisfies UploadBroadcast);
    }

    // Step 5 — done. Remove from queue and notify.
    await deleteItem(session.localId);
    emitForRow(session, { status: "complete", progress: 1, attachment });
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Upload failed";

    // Auth expiry parks instead of failing — chunks are durable
    // server-side, the Blob is durable in IDB, and the runner unparks
    // once a session probe succeeds. Not an attempt: no
    // counter bump, no attempt-log entry, no backoff (return true —
    // the row is ineligible until unparked, so the loop moves on).
    if (err instanceof AuthRequiredUploadError) {
      const freshRow = await getItem(item.localId).catch(() => undefined);
      if (freshRow === null) {
        // Row deleted mid-pass (cancel / sibling finalize) — same
        // bail-quietly rule as the generic handler below.
        log("processOne.row-gone-mid-pass", { localId: item.localId, error: message });
        return true;
      }
      await parkRowForAuth(freshRow ?? item, message, "runner");
      return true;
    }

    // Terminal errors (4xx that won't change on retry — invalid
    // category, removed draft, etc.) jump straight to MAX_ATTEMPTS
    // so the row fails immediately. Transient errors (5xx, network,
    // 408, 429) follow the backoff ladder — but ONLY zero-progress
    // passes count; see `resolveFailureOutcome`. The actual outcome
    // is computed below, after the fresh row read gives us the
    // progress delta.
    //
    // `passN` and `attempts` are deliberately separate. `passN` is the
    // real 1-indexed pass number used for the journal entry (item's
    // attempts counter + 1 — same shape regardless of failure mode).
    // `attempts` is the persisted counter that drives the status flip;
    // terminal errors force it to MAX_ATTEMPTS so the runner stops
    // retrying immediately. Conflating them would record a first-
    // attempt terminal as `n: 5`, hiding the actual position in the
    // journey.
    const isTerminal = err instanceof TerminalUploadError;
    const passN = item.attempts + 1;

    // Re-read the row from IDB so the journal entry + capture context
    // reflect the row's state at failure time (post-`doInit` /
    // post-chunk-loop), not the pre-pass snapshot.
    //
    // A `null` result (distinct from a caught read-error, which yields
    // `undefined`) means the row was DELETED mid-pass — the operator
    // cancelled it, or a sibling tab / broadcast finalized it. The
    // throw we're handling is the fallout (e.g. a chunk PUT 410'd on the
    // just-deleted session), not a real upload failure: the
    // `cancelled` / `complete` emit already fired. Bail quietly —
    // emitting `failed`/`pending` here would resurrect the row in the
    // global pill (`useUploadStatus` re-`set`s any non-terminal event)
    // and fire a spurious Sentry capture for a deliberate cancel.
    // Return `true`, not `false`: this is a successful no-op, so the
    // runner should move straight to the next item rather than take the
    // failure-backoff sleep in `runLoop`.
    const fresh = await getItem(item.localId).catch(() => undefined);
    if (fresh === null) {
      log("processOne.row-gone-mid-pass", { localId: item.localId, error: message });
      return true;
    }
    // Fall back to `item` on a read-error so the status flip + listener
    // emit still run.
    const currentRow = fresh ?? item;

    // Progress-aware accounting (field incident 2026-06-11): the
    // chunk loop persists each landed chunk, so the fresh row's
    // count vs the pre-pass snapshot IS the pass's progress delta.
    const progressed = currentRow.chunksUploaded.length > item.chunksUploaded.length;
    const { attempts, status } = resolveFailureOutcome({
      prevAttempts: item.attempts,
      isTerminal,
      progressed,
    });

    // Append this pass to the row's attempt journal. The `?? []`
    // defends against IDB rows created before `attemptLog` existed —
    // we don't bump DB_VERSION because schema migration would be
    // heavier than worth it for a transient queue, but pre-PR rows
    // legitimately lack the field. Bounded by MAX_ATTEMPTS so storage
    // stays fixed; slice keeps the most recent entries.
    const attemptEntry: UploadAttempt = {
      n: passN,
      startedAt: passStartedAt,
      endedAt: Date.now(),
      phase,
      pathway,
      chunksUploadedAtStart: item.chunksUploaded.length,
      chunksUploadedAtEnd: currentRow.chunksUploaded.length,
      error: message,
    };
    const nextAttemptLog = [...(currentRow.attemptLog ?? []), attemptEntry].slice(-MAX_ATTEMPTS);

    // Use `update()` (read-merge-write) rather than `putItem(...full row)`.
    // The `currentRow` fallback to `item` covers the IDB-read-error case
    // for breadcrumb/context purposes, but writing the stale `item`
    // back as a full row would clobber any state `doInit` / the chunk
    // loop persisted during this pass (`uploadId`, `chunkSize`,
    // `totalChunks`, `chunksUploaded`). `update()`'s internal read
    // sees the live row and merges only the fields we changed.
    //
    // Wrap in try/catch because `update()` doesn't swallow IDB
    // errors — its internal `getItem` throw would propagate and skip
    // the `captureException` + `emitForRow` below, masking the
    // upload failure entirely. We prefer "IDB write failed but the
    // operator sees the failed status + Sentry sees the event" over
    // "row stuck in `uploading` AND no signal anywhere."
    try {
      await update(item.localId, {
        status,
        attempts,
        lastError: message,
        updatedAt: Date.now(),
        attemptLog: nextAttemptLog,
        // E2E-trace milestone for the same pass — one write with the
        // attempt-journal entry rather than a second roundtrip.
        trace: appendTraceEvent(currentRow.trace, {
          t: Date.now(),
          e: "attempt-failed",
          d: { n: passN, phase, pathway, error: message.slice(0, 120) },
        }),
      });
    } catch {
      // IDB is in a bad state. Fall through to capture + emit so the
      // failure isn't silent; the next runner pass will re-attempt
      // (or fail again at the IDB layer).
    }

    // Terminal-only Sentry capture. Transient retries roll into the
    // journal but don't fire events — what matters is the
    // user-visible "this upload failed" moment. The journal + context
    // make the captured event replayable: file shape, environment,
    // and per-attempt journey are all there.
    if (status === "failed") {
      Sentry.captureException(err, {
        tags: tagsForRow(currentRow, "runner", isTerminal ? "terminal-error" : "max-attempts"),
        contexts: {
          upload: uploadContextFor(currentRow, attempts, isTerminal),
          uploadHistory: { attempts: nextAttemptLog },
          uploadEnvironment: uploadEnvironment(),
        },
      });
    }

    emitForRow(currentRow, {
      status: status === "failed" ? "failed" : "pending",
      progress: 0,
      error: message,
    });
    return false;
  }
}

/**
 * Hand the remaining chunk PUTs to Background Fetch and await the
 * result. The browser drives the requests independent of the page's
 * lifecycle — operator can switch apps mid-upload, screen can lock,
 * the chunks keep flowing. The SW's `backgroundfetchsuccess` listener
 * (in sw.ts) is the authoritative completion path: it calls /complete
 * and broadcasts the resulting Attachment on `pipetree-uploads`. The page
 * waits for THAT broadcast — not for the registration's `progress`
 * event hitting `result === "success"`, which on Pixel-class Chromium
 * does not fire reliably for short single-chunk uploads. The page
 * also polls `bgReg.result` as a backup signal in case the SW is on
 * an old build that doesn't have the `backgroundfetchsuccess` handler.
 *
 * On a page reload mid-fetch we re-attach to the in-flight registration
 * via `backgroundFetch.get(uploadId)` instead of starting a new one
 * (calling `.fetch()` with an in-use id throws).
 */
async function runViaBackgroundFetch(
  session: UploadQueueItem,
  missing: number[],
  present: Set<number>,
): Promise<UploadCompleteResponse | undefined> {
  log("bgfetch.start", {
    uploadId: session.uploadId,
    missing: missing.length,
    totalChunks: session.totalChunks,
    chunkSize: session.chunkSize ?? CLIENT_CHUNK_SIZE,
    fileSize: session.fileSize,
    swController: !!navigator.serviceWorker.controller,
  });
  // Timeout-wrap `.ready` so a wedged SW (failed install, stuck in
  // installing/redundant) fails loudly instead of hanging forever.
  // The page falls through to the in-page chunk loop on rejection.
  const reg = await Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("serviceWorker.ready timed out (10s)")), 10_000),
    ),
  ]);
  log("bgfetch.sw-ready", {
    uploadId: session.uploadId,
    active: !!reg.active,
    activeState: reg.active?.state,
    scope: reg.scope,
    controller: !!navigator.serviceWorker.controller,
  });

  // Reuse an existing in-flight registration if there is one. Calling
  // `.fetch()` with an id that's already registered throws.
  let bgReg = await reg.backgroundFetch.get(session.uploadId!);
  if (bgReg) {
    log("bgfetch.reattach", {
      uploadId: session.uploadId,
      result: bgReg.result,
      uploaded: bgReg.uploaded,
      uploadTotal: bgReg.uploadTotal,
      failureReason: bgReg.failureReason,
      recordsAvailable: bgReg.recordsAvailable,
    });

    // Pre-flight the server-side session before letting BG Fetch
    // resume. The browser persists registrations across page crashes,
    // but the server's `UploadSession` row may have been swept by GC
    // or had its scope target removed in the meantime. Letting BG
    // Fetch resume against a dead session means every chunk PUT 4xxs,
    // and the registration eventually fails with `bad-status` — which
    // BG Fetch treats as permanent and unrecoverable. Catching the
    // dead session here lets us abort the stale reg, wipe local
    // state, and re-init cleanly on the next pass. Only pre-flight
    // when the reg is still in-flight; terminal results route through
    // the normal poll/broadcast path below.
    if (bgReg.result === "") {
      const probeRes = await fetch(`/api/attachments/sessions/${session.uploadId}`, {
        credentials: "same-origin",
      });
      if (probeRes.status === 404 || probeRes.status === 410) {
        log("bgfetch.reattach-session-gone", {
          uploadId: session.uploadId,
          status: probeRes.status,
        });
        // Tag the abort as page-initiated so `markSiblingRowFailed`
        // skips the cross-tab cleanup when the SW's
        // `backgroundfetchabort` event broadcasts back to us.
        if (session.uploadId) expectedAbortIds.add(session.uploadId);
        try {
          await bgReg.abort();
        } catch {
          // Already terminated — nothing to abort.
        }
        await update(session.localId, {
          uploadId: null,
          chunkSize: null,
          totalChunks: null,
          chunksUploaded: [],
          backgroundFetchRegistered: false,
        });
        throw new Error("bgfetch session vanished server-side; will re-init");
      }
    }
  }
  // A lingering FINALIZED-failed registration (the fail event's
  // waitUntil hasn't settled, so `get()` still returns it) would make
  // the poll below fail instantly and waste a ladder rung. Abort it
  // (expectedAbortIds gates our own broadcast) and register fresh —
  // `missing` already excludes whatever it managed to land, courtesy
  // of the probe that preceded this call.
  if (bgReg && bgReg.result === "failure") {
    log("bgfetch.reattach-finalized-failure", {
      uploadId: session.uploadId,
      failureReason: bgReg.failureReason,
    });
    // Mirror abortBackgroundFetch's tag hygiene: abort() resolving
    // false (already terminal — the common case here) or throwing
    // means no `backgroundfetchabort` event will fire to consume the
    // tag, so drop it or it lingers and swallows a later real
    // broadcast for this id.
    if (session.uploadId) expectedAbortIds.add(session.uploadId);
    try {
      const aborted = await bgReg.abort();
      if (!aborted && session.uploadId) expectedAbortIds.delete(session.uploadId);
    } catch {
      if (session.uploadId) expectedAbortIds.delete(session.uploadId);
    }
    bgReg = undefined;
  }
  if (!bgReg) {
    const chunkSize = session.chunkSize ?? CLIENT_CHUNK_SIZE;
    const requests = missing.map(
      (n) =>
        new Request(`/api/attachments/sessions/${session.uploadId}/${n}`, {
          method: "PUT",
          headers: { "Content-Type": "application/octet-stream" },
          body: session.file.slice(n * chunkSize, Math.min((n + 1) * chunkSize, session.fileSize)),
          credentials: "same-origin",
        }),
    );
    try {
      bgReg = await reg.backgroundFetch.fetch(session.uploadId!, requests, {
        title: `Uploading ${session.fileName}`,
        // public/branding/icon-192.png is served as /branding/icon-192.png
        // by Next's static handler. Chrome may silently refuse to
        // register the BG Fetch when the icon URL 404s.
        icons: [{ sizes: "192x192", src: "/branding/icon-192.png", type: "image/png" }],
        downloadTotal: 0,
      });
    } catch (err) {
      log("bgfetch.register-failed", {
        uploadId: session.uploadId,
        error: err instanceof Error ? err.message : String(err),
      });
      // Registration-API breakage (quota, permissions, browser bug) —
      // the ONE case that demotes this row to the in-page engine.
      // Network outcomes never set this; they retry
      // the engine via the ladder. Best-effort: an IDB hiccup here
      // must not mask the registration error we're about to rethrow.
      try {
        await update(session.localId, { backgroundFetchAbandoned: true });
        await traceEvent(session.localId, "bgfetch.api-broken", {
          error: err instanceof Error ? err.message.slice(0, 120) : String(err),
        });
      } catch {
        // Demotion hint lost — the next pass retries registration and
        // re-learns; the original error below is the signal that matters.
      }
      throw err;
    }
    log("bgfetch.registered", {
      uploadId: session.uploadId,
      uploadTotal: bgReg.uploadTotal,
      uploaded: bgReg.uploaded,
      result: bgReg.result,
      recordsAvailable: bgReg.recordsAvailable,
    });
  }

  await update(session.localId, { backgroundFetchRegistered: true });

  // Two sources can advance the UI: the native `progress` event AND
  // the 1s poll tick. Both routed through `reportProgress(uploaded)`,
  // deduped by `uploaded` so double-firing is a no-op. Why two:
  // Chromium's `progress` event on a re-attached BackgroundFetchRegistration
  // (after a page crash + reload, when the SW's BG Fetch is still
  // running) often doesn't fire reliably — the registration sits
  // with a growing `uploaded` value and the page would never see
  // it without the poll-driven path.
  const totalChunks = session.totalChunks ?? 1;
  const chunkSize = session.chunkSize ?? CLIENT_CHUNK_SIZE;
  const presentCount = totalChunks - missing.length;
  let lastReportedUploaded = -1;
  const reportProgress = (uploadedBytes: number) => {
    if (uploadedBytes === lastReportedUploaded) return;
    lastReportedUploaded = uploadedBytes;
    const total = bgReg.uploadTotal || 1;
    const chunkFraction = total > 0 ? uploadedBytes / total : 0;
    const completedChunks = presentCount + Math.round(chunkFraction * missing.length);
    // Per-byte progress isn't logged — `bgfetch.poll` already gives a
    // 1Hz heartbeat that includes the same uploaded/uploadTotal data,
    // and Chromium's progress event can fire 100+ times per upload
    // which floods the console without adding signal.
    emitForRow(session, {
      status: "uploading",
      progress: Math.min(1, completedChunks / totalChunks),
    });

    // Persist `chunksUploaded` to IDB. BG Fetch uploads requests in
    // array order, so the first floor(uploaded / chunkSize) entries
    // of `missing` are the ones the browser has finished PUT-ing.
    // Without this, a reload mid-fetch shows progress = 0 until the
    // server probe completes (since the in-page loop was the only
    // place writing chunksUploaded). Best-effort: probe will
    // reconcile against the authoritative server-side mask on the
    // next runner pass, and a one-tick lag here is harmless.
    const sentFromMissing = Math.min(missing.length, Math.floor(uploadedBytes / chunkSize));
    if (sentFromMissing > 0) {
      const persistedChunks = new Set(present);
      for (let i = 0; i < sentFromMissing; i++) persistedChunks.add(missing[i]);
      void update(session.localId, {
        chunksUploaded: Array.from(persistedChunks).sort((a, b) => a - b),
        updatedAt: Date.now(),
      });
    }
  };
  const onProgress = () => reportProgress(bgReg.uploaded);
  bgReg.addEventListener("progress", onProgress);

  try {
    // Three signals can resolve us. First one wins:
    //   1. SW broadcasts "complete" → authoritative happy path.
    //   2. SW broadcasts "failed" → reject.
    //   3. `bgReg.result` polled to a terminal state → page calls
    //      /complete itself (covers stale-SW-without-our-handler).
    // The poll has its own watchdog: if `bgReg.uploaded` doesn't
    // advance for BG_FETCH_STUCK_TIMEOUT_MS, it rejects with
    // BackgroundFetchStuckError, we abort the registration, and
    // bubble the error up — processOne's catch rides the progress-
    // aware ladder and the next pass re-registers BG Fetch for
    // whatever's still missing (retry the engine,
    // don't demote to in-page). Each poll tick also calls
    // reportProgress so the UI advances on re-attached registrations
    // whose native progress event is silent.
    const broadcastP = awaitBroadcastedComplete(session.uploadId!, 30 * 60 * 1000);
    const pollP = pollBackgroundFetchResult(bgReg, (uploaded) => reportProgress(uploaded));

    let winner:
      | { kind: "broadcast"; value: UploadBroadcast | null }
      | { kind: "poll"; value: "success" | "failure" };
    // Best-effort flag clear before every engine-failure throw: the
    // registration is known dead at those points and the SW did not
    // finalize. A stale `backgroundFetchRegistered: true` makes a
    // later probe-404 (session GC'd/expired) read as "completed
    // elsewhere" and wrongly DELETE the row instead of re-initing.
    const clearRegisteredFlag = () =>
      update(session.localId, { backgroundFetchRegistered: false }).catch(() => {
        // IDB hiccup — worst case the stale flag survives one pass.
      });

    try {
      winner = await Promise.race([
        broadcastP.then((b) => ({ kind: "broadcast" as const, value: b })),
        pollP.then((r) => ({ kind: "poll" as const, value: r })),
      ]);
    } catch (err) {
      if (err instanceof BackgroundFetchStuckError) {
        log("bgfetch.stuck", { uploadId: session.uploadId, uploaded: bgReg.uploaded });
        // Tag the abort as page-initiated so `markSiblingRowFailed`
        // skips the requeue when the SW's `backgroundfetchabort`
        // event broadcasts back to us — the runner's catch is about
        // to do the accounting itself (ladder + re-register). Same
        // tag hygiene as abortBackgroundFetch: no event will fire
        // when abort() resolves false or throws, so drop the tag.
        if (session.uploadId) expectedAbortIds.add(session.uploadId);
        try {
          const aborted = await bgReg.abort();
          if (!aborted && session.uploadId) expectedAbortIds.delete(session.uploadId);
        } catch {
          // abort() rejects if the registration already terminated —
          // either way, we're done with it.
          if (session.uploadId) expectedAbortIds.delete(session.uploadId);
        }
        await clearRegisteredFlag();
      }
      throw err;
    }

    log("bgfetch.winner", {
      uploadId: session.uploadId,
      kind: winner.kind,
      value: winner.kind === "broadcast" ? winner.value?.type : winner.value,
    });

    if (winner.kind === "broadcast") {
      if (winner.value?.type === "complete") return winner.value.attachment;
      if (winner.value?.type === "failed") {
        await clearRegisteredFlag();
        throw new Error(winner.value.error);
      }
      // 30-min broadcast timeout with no result. Fall through to a
      // page-side /complete attempt.
    }

    if (winner.kind === "poll") {
      if (winner.value === "failure") {
        await clearRegisteredFlag();
        throw new Error(bgReg.failureReason || "background fetch failed");
      }
      // Poll observed `bgReg.result === "success"`. The SW's
      // `backgroundfetchsuccess` handler also fires on this terminal
      // state and POSTs /complete, broadcasting the resulting
      // Attachment. Prefer its broadcast over a redundant page-side
      // /complete:
      //
      // 1. Eliminates the 404 noise when our POST loses the race to
      //    the SW's already-finalized /complete (loser gets "session
      //    not found", correct semantically but ugly in the console).
      // 2. Fixes a stuck-pending-row UI bug. The previous flow did
      //    `doComplete → 404 → awaitBroadcastedComplete(5s)`, but the
      //    SW's broadcast had ALREADY fired and been consumed by the
      //    original `broadcastP` armed above. The second awaiter
      //    waited for a broadcast that would never come, timed out,
      //    and returned `attachment: undefined`. The runner's step 5
      //    then deleted the IDB row but emitted `complete` without
      //    attachment data, so the optimistic placeholder lingered
      //    in the UI until the next change-stream poll surfaced the
      //    real Attachment.
      //
      // Reuse the original `broadcastP` — it's still listening for
      // this uploadId. 30s covers slow SW finalize (image variants,
      // sharp transcoding); old SW builds without the
      // `backgroundfetchsuccess` handler fall through and we call
      // /complete ourselves below.
      const fromBroadcast = await Promise.race([
        broadcastP,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 30_000)),
      ]);
      if (fromBroadcast?.type === "complete") return fromBroadcast.attachment;
      if (fromBroadcast?.type === "failed") {
        await clearRegisteredFlag();
        throw new Error(fromBroadcast.error);
      }
    }

    await update(session.localId, { status: "completing", updatedAt: Date.now() });
    // See in-page path above for the rationale — listeners need a
    // visible state transition while server-side finalize runs.
    emitForRow(session, { status: "completing", progress: 1 });
    // /complete is idempotent: if the SW won the finalize race it returns the
    // REAL attachment (looked up by uploadId), not a silent "done"; a lost
    // upload throws (410/404). So `direct` always carries the payload.
    const direct = await doComplete(session);
    broadcastChannel?.postMessage({
      type: "complete",
      uploadId: session.uploadId!,
      attachment: direct,
    } satisfies UploadBroadcast);
    return direct;
  } finally {
    bgReg.removeEventListener("progress", onProgress);
  }
}

/**
 * Poll `bgReg.result` until it transitions to a terminal value.
 * Workaround for Chromium's unreliable `progress` event firing on
 * page-side BackgroundFetchRegistration objects — one second of
 * polling overhead is irrelevant against a chunked upload's wall
 * clock and lets us actually notice when the BG fetch finishes.
 *
 * `onTick` fires every poll tick with the current `bgReg.uploaded`
 * value, regardless of whether it advanced. Caller dedupes; the
 * point is to give the UI a progress signal even on a re-attached
 * registration where the native `progress` event is silent.
 *
 * Watchdogs `bgReg.uploaded`: if uploaded bytes don't advance for
 * `BG_FETCH_STUCK_TIMEOUT_MS`, rejects with `BackgroundFetchStuckError`.
 * Covers the "OS killed BG Fetch silently mid-flight" failure mode
 * (Pixel battery optimization, others) where the registration sits
 * non-terminal forever and no `backgroundfetchfail` event ever fires.
 * Without the watchdog the page would wait the full 30-min broadcast
 * timeout — exactly the "hangs indefinitely" symptom the operator sees.
 */
function pollBackgroundFetchResult(
  bgReg: BackgroundFetchRegistration,
  onTick?: (uploaded: number) => void,
): Promise<"success" | "failure"> {
  return new Promise((resolve, reject) => {
    let lastUploaded = bgReg.uploaded;
    let lastProgressAt = Date.now();
    let lastTickAt = Date.now();
    let tickCount = 0;
    const tick = () => {
      tickCount++;
      const now = Date.now();
      const dtSinceLastTick = now - lastTickAt;
      lastTickAt = now;

      // Tab-suspension recovery. If the gap since the last tick is
      // much larger than the 1Hz poll interval, the page was
      // backgrounded (iOS PWA suspension, screen-lock, OS app-switch)
      // and `setTimeout` was paused. `Date.now()` kept advancing in
      // wall-clock, so a naive `Date.now() - lastProgressAt` measure
      // would (incorrectly) trip the stuck watchdog even if BG Fetch
      // — which runs in a separate process on Chromium and is
      // explicitly designed to survive tab suspension — continued
      // working. Reset the progress baseline so BG Fetch gets a fresh
      // window of awake-time to demonstrate movement before we call
      // it stuck.
      if (dtSinceLastTick > POLL_SUSPENSION_GAP_MS) {
        log(
          "bgfetch.poll.resumed-from-suspension",
          { uploadId: bgReg.id, dtSinceLastTick, uploaded: bgReg.uploaded },
          "transition",
        );
        lastProgressAt = now;
      }

      const dtSinceProgress = now - lastProgressAt;
      log(
        "bgfetch.poll",
        {
          uploadId: bgReg.id,
          tick: tickCount,
          result: bgReg.result,
          uploaded: bgReg.uploaded,
          uploadTotal: bgReg.uploadTotal,
          failureReason: bgReg.failureReason,
          recordsAvailable: bgReg.recordsAvailable,
          dtSinceProgress,
        },
        "tick",
      );
      // Surface uploaded-bytes to the caller every tick so a
      // re-attached registration (post-crash, post-reload) advances
      // the UI even when the native progress event is silent.
      // Caller dedupes by value.
      onTick?.(bgReg.uploaded);
      if (bgReg.result === "success") return resolve("success");
      if (bgReg.result === "failure") return resolve("failure");

      if (bgReg.uploaded > lastUploaded) {
        lastUploaded = bgReg.uploaded;
        lastProgressAt = now;
      } else if (dtSinceProgress > BG_FETCH_STUCK_TIMEOUT_MS) {
        return reject(new BackgroundFetchStuckError());
      }

      setTimeout(tick, 1000);
    };
    tick();
  });
}

/** In-page sequential chunk uploader — the universal fallback. Runs on
 *  iOS, Firefox, and any Android Chromium where Background Fetch was
 *  unavailable, abandoned (stuck-watchdog tripped on a previous pass),
 *  or skipped because the missing set is empty. PUTs are idempotent
 *  per spec, so a re-run after a partial in-page or BG-Fetch attempt
 *  just no-ops the chunks already on the server. */
/** Concurrent chunk PUTs per upload. Field LTE upstream pays
 *  per-request overhead (TLS round-trips, TCP slow-start ramp) on
 *  every 1-4 MB chunk; sequential PUTs leave the pipe idle between
 *  them. Three lanes keeps the pipe filled without competing with
 *  the page's own traffic or hammering the proxy. The submission-
 *  level queue stays single-flight — this parallelizes WITHIN one
 *  upload only. */
const CHUNK_CONCURRENCY = 3;

/** Bounded-concurrency pool: run `worker` over `items` with at most
 *  `limit` in flight. The first rejection stops new launches,
 *  in-flight workers settle, then the pool rejects with that first
 *  error — matching the sequential loop's fail-the-pass semantics
 *  while letting already-launched chunks land (the resume probe
 *  credits them on the next pass). Single-threaded JS makes the
 *  shared cursor safe. Pure for testability. */
export async function runPool<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  // Programming-error guard, not runtime tolerance: a clamped-to-1
  // limit would hide a caller bug, and a NaN limit is worse —
  // `Array.from({length: NaN})` is zero lanes, i.e. the pool would
  // silently resolve having processed NOTHING.
  if (!Number.isInteger(limit) || limit < 1) {
    throw new Error(`runPool: limit must be a positive integer (got ${String(limit)})`);
  }
  let nextIndex = 0;
  let firstError: unknown = null;
  let errored = false;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    for (;;) {
      if (errored) return;
      const i = nextIndex++;
      if (i >= items.length) return;
      try {
        await worker(items[i]);
      } catch (err) {
        if (!errored) {
          errored = true;
          firstError = err;
        }
        return;
      }
    }
  });
  await Promise.all(lanes);
  if (errored) throw firstError;
}

async function runViaInPageChunkLoop(
  session: UploadQueueItem,
  missing: number[],
  present: Set<number>,
): Promise<void> {
  log("inpage.start", {
    uploadId: session.uploadId,
    missing: missing.length,
    present: present.size,
    totalChunks: session.totalChunks,
    concurrency: CHUNK_CONCURRENCY,
  });
  // Per-chunk bookkeeping must stay single-writer: `update()` is
  // read-merge-write, so two lanes persisting concurrently would
  // interleave at the await points and drop each other's chunks
  // (the classic lost update). Lanes record completions through a
  // serialized persist chain instead. Persist failures are
  // swallowed — the chunk is on the server regardless; the resume
  // probe re-credits it if the local hint is stale.
  let persistChain: Promise<void> = Promise.resolve();
  const recordLanded = (n: number) => {
    present.add(n);
    emitForRow(session, {
      status: "uploading",
      progress: present.size / (session.totalChunks ?? 1),
    });
    persistChain = persistChain
      .then(() =>
        update(session.localId, {
          chunksUploaded: Array.from(present).sort((a, b) => a - b),
          updatedAt: Date.now(),
        }),
      )
      .catch(() => {
        // IDB hiccup — server state is authoritative via the probe.
      });
  };

  await runPool(missing, CHUNK_CONCURRENCY, async (n) => {
    const t0 = Date.now();
    await doChunk(session, n);
    log(
      "inpage.chunk",
      {
        uploadId: session.uploadId,
        n,
        dt: Date.now() - t0,
      },
      "tick",
    );
    recordLanded(n);
  });
  // Let the last persists land before the caller flips to completing.
  await persistChain;
  log("inpage.done", { uploadId: session.uploadId });
}

async function doInit(item: UploadQueueItem): Promise<UploadQueueItem> {
  const totalChunks = Math.ceil(item.fileSize / CLIENT_CHUNK_SIZE);
  const res = await fetch("/api/attachments/init", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      scope: item.scope,
      submissionId: item.submissionId,
      scopeId: item.scopeId,
      category: item.category,
      caption: item.caption,
      fileName: item.fileName,
      fileSize: item.fileSize,
      fileType: item.fileType,
      totalChunks,
      chunkSize: CLIENT_CHUNK_SIZE,
      imageMetadata: item.imageMetadata,
      // Black-box correlation handle: lands on `UploadSession` so the
      // server-side `upload.abandoned` sweep can name the client
      // context whose journal/sentinel knows how it died.
      clientTabId: getTabId(),
    }),
    credentials: "same-origin",
  });
  if (!res.ok) {
    const detail = await res
      .json()
      .then((b: unknown) => (b as { detail?: string } | null)?.detail)
      .catch(() => null);
    throwUploadError(res.status, detail ?? `init failed (${res.status})`);
  }
  const body = (await res.json()) as UploadInitResponse;

  // Recompute totalChunks against the server's accepted chunkSize —
  // the server may downgrade. The wire schema enforces totalChunks
  // matches its own (chunkSize, fileSize), so re-emit on mismatch.
  const negotiatedTotal = Math.ceil(item.fileSize / body.chunkSize);
  const updated: UploadQueueItem = {
    ...item,
    uploadId: body.uploadId,
    chunkSize: body.chunkSize,
    totalChunks: negotiatedTotal,
    trace: appendTraceEvent(item.trace, {
      t: Date.now(),
      e: "init",
      d: { uploadId: body.uploadId, chunkSize: body.chunkSize, totalChunks: negotiatedTotal },
    }),
    updatedAt: Date.now(),
  };
  await putItem(updated);
  return updated;
}

type ProbeResult =
  /** Server is still tracking the session; `received` is the set of
   *  chunk indexes already accepted. */
  | { kind: "received"; received: number[] }
  /** Server has no record of this session AND we'd previously handed
   *  the chunk PUTs to Background Fetch. Treat as "completed during
   *  the page-dead window" — drop the row and recover the attachment
   *  via the SW's broadcast (or fall back to parent GET). */
  | { kind: "completed-elsewhere" };

async function doProbe(item: UploadQueueItem): Promise<ProbeResult> {
  const res = await fetch(`/api/attachments/sessions/${item.uploadId}`, {
    credentials: "same-origin",
  });
  if (res.status === 404) {
    if (item.backgroundFetchRegistered) {
      // BG fetch was in flight at some point and the session is now
      // gone — the SW must have run /complete and torn it down. The
      // upload is done; the runner doesn't need to re-init.
      return { kind: "completed-elsewhere" };
    }
    // Otherwise: expired-and-swept by GC, or never committed. Wipe
    // local state so the next pass re-inits from scratch.
    await update(item.localId, {
      uploadId: null,
      chunkSize: null,
      totalChunks: null,
      chunksUploaded: [],
    });
    throw new Error("session vanished server-side; will re-init");
  }
  // 410 Gone = session expired. Same recovery as the 404 path:
  // forget the uploadId, re-init from scratch on the next pass.
  // Without this branch the runner would treat 410 as a transient
  // error and back off five attempts on a session that is never
  // coming back.
  if (res.status === 410) {
    await update(item.localId, {
      uploadId: null,
      chunkSize: null,
      totalChunks: null,
      chunksUploaded: [],
    });
    throw new Error("session expired; will re-init");
  }
  if (!res.ok) {
    throwUploadError(res.status, `probe failed (${res.status})`);
  }
  const body = (await res.json()) as UploadProbeResponse;
  return { kind: "received", received: body.receivedChunks };
}

async function doChunk(item: UploadQueueItem, n: number): Promise<void> {
  const chunkSize = item.chunkSize ?? CLIENT_CHUNK_SIZE;
  const start = n * chunkSize;
  const end = Math.min(start + chunkSize, item.fileSize);
  const blob = item.file.slice(start, end);
  const res = await fetch(`/api/attachments/sessions/${item.uploadId}/${n}`, {
    method: "PUT",
    headers: { "Content-Type": "application/octet-stream" },
    body: blob,
    credentials: "same-origin",
  });
  if (!res.ok) {
    // Chunk PUTs keep their historical all-else-transient semantics
    // (a mid-file 4xx usually means the session raced away and the
    // probe/re-init path sorts it out) — but a 401 is the session
    // itself dying, so it parks like every other step.
    if (classifyUploadFailure(res.status) === "auth") {
      throw new AuthRequiredUploadError(`chunk ${n} failed (${res.status})`);
    }
    throw new Error(`chunk ${n} failed (${res.status})`);
  }
}

/** Returns the Attachment for this upload, or throws — never null. /complete is
 *  idempotent: if a sibling (SW / another tab) won the finalize race, the
 *  server looks the attachment up by uploadId and returns it, so there is no
 *  "gone → null" case anymore. Throws AuthRequiredUploadError (401),
 *  TerminalUploadError (410 gone / 404 / other terminal 4xx), or a plain Error
 *  (transient: 409 incomplete, 408, 429, 5xx) per classifyUploadFailure. */
async function doComplete(item: UploadQueueItem): Promise<UploadCompleteResponse> {
  // Ship the e2e trace with the finalize call — the flight recorder
  // lands with the aircraft. The server persists it as UploadTrace
  // (rendered by `pipetree uploads:trace <uploadId>`); on failure
  // paths the trace instead rides the Sentry captures. Best-effort:
  // a trace-read hiccup falls back to a bodyless POST (the server
  // treats the body as optional), never blocks the finalize.
  let body: string | null = null;
  try {
    const fresh = await getItem(item.localId);
    const clientTrace = appendTraceEvent(fresh?.trace ?? item.trace, {
      t: Date.now(),
      e: "complete.request",
    });
    body = JSON.stringify({ clientTrace });
  } catch {
    body = null;
  }
  const res = await fetch(`/api/attachments/sessions/${item.uploadId}/complete`, {
    method: "POST",
    credentials: "same-origin",
    ...(body !== null ? { headers: { "Content-Type": "application/json" }, body } : {}),
  });
  if (!res.ok) {
    // Try JSON first (our API's ProblemDetails shape); fall back to
    // text for proxy-injected errors that aren't JSON (nginx 502
    // bodies, Cloudflare error pages, etc.) so the UI surface gets
    // an actual reason instead of a generic "(NNN)".
    let detail: string | null = null;
    const cloned = res.clone();
    try {
      const body = (await cloned.json()) as { detail?: string } | null;
      detail = body?.detail ?? null;
    } catch {
      try {
        const text = await res.text();
        detail = text.trim().slice(0, 200) || null;
      } catch {
        // give up
      }
    }
    // Status carries the verdict, by classifyUploadFailure:
    //   409 incomplete  → transient (resume the missing chunks)
    //   410 gone        → terminal  (session expired / target gone — lost)
    //   404 not found   → terminal  (no session, no attachment)
    // There is NO silent "assume done": a finalize-race loser gets a 200 with
    // the REAL attachment (the route looks it up by uploadId), so this never
    // returns null. Either we have the attachment below, or we threw.
    throwUploadError(res.status, detail ?? `complete failed (${res.status})`);
  }
  return (await res.json()) as UploadCompleteResponse;
}

async function update(localId: string, patch: Partial<UploadQueueItem>): Promise<void> {
  const cur = await getItem(localId);
  if (!cur) return;
  await putItem({ ...cur, ...patch });
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
