import { defaultCache } from "@serwist/next/worker";
import type { PrecacheEntry, RuntimeCaching, SerwistGlobalConfig } from "serwist";
import { CacheFirst, ExpirationPlugin, Serwist } from "serwist";
import * as Sentry from "@sentry/browser";
import { CLIENT_SENTRY_DSN, SENTRY_RELEASE } from "@/lib/sentry-config";
import { chainNextUpload } from "@/lib/uploads/sw-chain";

declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

// Hostname-based dev gate for Sentry. Can't reuse `SENTRY_ENABLED`
// from sentry-config because serwist bundles this file with
// NODE_ENV=production regardless of the consumer's intent (same
// reason the precache rule below does its own hostname check —
// see the comment around `isDev` for the bundler-constant-folding
// rationale). At runtime we can read `self.location.hostname`
// honestly, so dev SW (`npm run dev` with DEV_SW=1) skips Sentry
// init while prod SW initializes normally.
const isDevHostname =
  self.location.hostname === "localhost" || self.location.hostname === "127.0.0.1";

// Errors-only Sentry for the SW context. Page-side Sentry doesn't
// see SW errors, and SW errors don't propagate to the page in any
// actionable way — without this, exceptions thrown in BG Fetch
// lifecycle handlers are invisible. DSN is a committed constant in
// sentry-config.ts (Sentry treats DSNs as non-secret identifiers).
if (!isDevHostname && CLIENT_SENTRY_DSN) {
  Sentry.init({
    dsn: CLIENT_SENTRY_DSN,
    release: SENTRY_RELEASE,
    // Distinguish SW-originated events from page-originated ones in
    // the dashboard.
    initialScope: { tags: { runtime: "service-worker" } },
    // No DOM, no navigation — Replay/BrowserTracing/BrowserSession
    // are noise in a worker.
    tracesSampleRate: 0,
    integrations: (defaults) =>
      defaults.filter(
        (i) => i.name !== "BrowserTracing" && i.name !== "Replay" && i.name !== "BrowserSession",
      ),
  });
}

/**
 * Runtime caching strategy.
 *
 * We inherit @serwist/next's defaultCache for most rules, but override
 * the `_next/static/**` rules because their defaults are too
 * conservative for a real App Router project:
 *
 * defaultCache caps `_next/static/**.js` at 64 entries / 1 day. A
 * medium-sized Next.js app easily has 100+ chunks, so the LRU
 * expiration plugin kicks in and evicts chunks the currently-running
 * page still references. When the client-side router later asks for
 * an evicted chunk, cache miss → network fetch → if the server has
 * rebuilt, 404 → silent navigation failure.
 *
 * The URLs are content-hashed, so they're immutable. Cache them
 * effectively forever and raise the cap high enough to hold the
 * whole route graph. The ServiceWorkerUpdater client component
 * catches the rare "SW took over with a newer build" case by
 * reloading on controllerchange, which gets a fresh HTML + chunk
 * manifest that matches the new SW's caches.
 */
const IMMUTABLE_MAX_ENTRIES = 512;
const IMMUTABLE_MAX_AGE_SECONDS = 90 * 24 * 60 * 60; // 90 days

const nextStaticJs: RuntimeCaching = {
  matcher: /\/_next\/static\/.+\.js$/i,
  handler: new CacheFirst({
    cacheName: "next-static-js-assets",
    plugins: [
      new ExpirationPlugin({
        maxEntries: IMMUTABLE_MAX_ENTRIES,
        maxAgeSeconds: IMMUTABLE_MAX_AGE_SECONDS,
        maxAgeFrom: "last-used",
      }),
    ],
  }),
};

const nextStaticCss: RuntimeCaching = {
  matcher: /\/_next\/static\/.+\.css$/i,
  handler: new CacheFirst({
    cacheName: "next-static-css-assets",
    plugins: [
      new ExpirationPlugin({
        maxEntries: IMMUTABLE_MAX_ENTRIES,
        maxAgeSeconds: IMMUTABLE_MAX_AGE_SECONDS,
        maxAgeFrom: "last-used",
      }),
    ],
  }),
};

// Our overrides must come BEFORE defaultCache rules so Serwist's
// first-match-wins picks them. Strip the defaultCache rules we're
// replacing so they don't double-handle.
const runtimeCaching: RuntimeCaching[] = [
  nextStaticJs,
  nextStaticCss,
  ...defaultCache.filter((rule) => {
    const src = rule.matcher.toString();
    // Remove defaultCache's _next/static JS rule (we replaced it)
    if (src.includes("_next") && src.includes("static")) return false;
    return true;
  }),
];

// Skip precache in dev. The manifest snapshots chunk hashes at SW
// build, but HMR invalidates them seconds later — install then fires
// `bad-precaching-response: status 404` for chunks the dev server
// has already replaced. Runtime caching, Background Fetch, and the
// rest of the SW install just fine without precache. `isDevHostname`
// reused from the Sentry gate up top; see that comment for why
// hostname rather than NODE_ENV.

const serwist = new Serwist({
  precacheEntries: isDevHostname ? [] : self.__SW_MANIFEST,
  skipWaiting: true,
  clientsClaim: true,
  navigationPreload: true,
  runtimeCaching,
  fallbacks: {
    entries: [
      {
        url: "/~offline",
        // Only fall back on real navigations when the client is
        // actually offline. The previous matcher fired on every
        // document request, which meant transient fetch hiccups
        // during normal online use bounced users to the offline
        // page and masked real failures.
        matcher({ request }) {
          return request.mode === "navigate" && !self.navigator.onLine;
        },
      },
    ],
  },
});

serwist.addEventListeners();

// ============================================================================
// Background Fetch — finalize chunked uploads when the page is dead
// ============================================================================

/**
 * `backgroundfetchsuccess` fires after the browser has uploaded every
 * chunk Request the page handed to it. Whether the page is still alive
 * doesn't matter — that's the point. The browser drove the chunk PUTs;
 * we just have to call /complete and tell anyone who's listening.
 *
 * The page-side runner ALSO calls /complete on a live page, so this
 * handler races. The complete endpoint returns 410 to whichever loses;
 * the BroadcastChannel message lets the loser recover the Attachment
 * record without an extra GET. See docs/platform/resumable-uploads.md.
 */

interface UploadCompleteResponseLite {
  id: number;
  fileName: string;
}

type UploadBroadcast =
  | {
      type: "complete";
      uploadId: string;
      attachment: UploadCompleteResponseLite & Record<string, unknown>;
    }
  | {
      type: "failed";
      uploadId: string;
      error: string;
      /** HTTP status behind the failure when this worker could read
       *  one (registration records / the /complete response). The
       *  page-side handler parks 401s as `pending_auth` instead of
       *  terminal-failing them. Mirrors queue.ts's copy. */
      status?: number;
    };

function postBroadcast(message: UploadBroadcast) {
  try {
    const channel = new BroadcastChannel("pipetree-uploads");
    channel.postMessage(message);
    channel.close();
  } catch {
    // BroadcastChannel unsupported — silent. The next page mount's
    // probe-404 path still recovers via parent GET.
  }
}

function regSnapshot(reg: BackgroundFetchRegistration) {
  return {
    id: reg.id,
    result: reg.result,
    failureReason: reg.failureReason,
    downloaded: reg.downloaded,
    uploaded: reg.uploaded,
    downloadTotal: reg.downloadTotal,
    uploadTotal: reg.uploadTotal,
    recordsAvailable: reg.recordsAvailable,
  };
}

// Device-class snapshot for SW Sentry events. `navigator` exists in
// service workers, but `performance.memory` is DOM-only — its absence
// here is expected. Lets us correlate fail events with low-memory
// devices the same way the page-side Sentry events do.
function deviceSnapshot(): Record<string, unknown> {
  const nav = self.navigator as WorkerNavigator & { deviceMemory?: number };
  return {
    deviceMemory: nav.deviceMemory ?? null,
    hardwareConcurrency: nav.hardwareConcurrency ?? null,
  };
}

self.addEventListener("backgroundfetchsuccess", (event: BackgroundFetchEvent) => {
  const uploadId = event.registration.id;
  console.info("[uploads.sw] backgroundfetchsuccess", regSnapshot(event.registration));
  event.waitUntil(
    (async () => {
      try {
        const t0 = Date.now();
        const res = await fetch(`/api/attachments/sessions/${uploadId}/complete`, {
          method: "POST",
          credentials: "same-origin",
        });
        console.info("[uploads.sw] complete", {
          uploadId,
          status: res.status,
          dt: Date.now() - t0,
        });
        if (res.status === 404 || res.status === 410) {
          // The page won the race. Nothing to broadcast.
          return;
        }
        if (!res.ok) {
          // Carry the server's error detail, not just the status — a
          // bare "(409)" hides whether it was session-expired vs
          // target-gone vs incomplete-chunks, and this string is all
          // the page-side Sentry capture gets. (Telemetry hole found
          // while chasing the end-of-upload crash class.)
          const detail = await res
            .json()
            .then((b: unknown) => b as { detail?: string; error?: string } | null)
            .then((b) => b?.detail ?? b?.error ?? null)
            .catch(() => null);
          postBroadcast({
            type: "failed",
            uploadId,
            error: `complete failed (${res.status}${detail ? `: ${detail}` : ""})`,
            status: res.status,
          });
          return;
        }
        const attachment = (await res.json()) as UploadCompleteResponseLite &
          Record<string, unknown>;
        postBroadcast({ type: "complete", uploadId, attachment });
      } catch (err) {
        console.error(`[uploads.sw] complete failed for ${uploadId}`, err);
        Sentry.captureException(err, {
          tags: { area: "sw.bgfetch.complete" },
          extra: { uploadId, ...deviceSnapshot() },
        });
        postBroadcast({
          type: "failed",
          uploadId,
          error: err instanceof Error ? err.message : "complete failed",
        });
      } finally {
        // Chain the BATCH: the page runner is frozen while
        // backgrounded, so starting the next pending row is OUR job
        // when no visible client exists. Best-effort; see sw-chain.ts.
        await chainNextUpload(self);
      }
    })(),
  );
});

self.addEventListener("backgroundfetchfail", (event: BackgroundFetchEvent) => {
  console.warn("[uploads.sw] backgroundfetchfail", regSnapshot(event.registration));
  // `bad-status` specifically means the server returned a non-2xx
  // for one of the chunk PUTs — usually the session was GC'd between
  // a crash and the recovery, leaving BG Fetch holding requests for
  // a dead session. Other reasons (quota-exceeded, fetch-error, etc.)
  // are environmental. Tag the failureReason so Sentry filtering can
  // separate the recovery-bug class from the rest.
  event.waitUntil(
    (async () => {
      // Pull the ACTUAL HTTP statuses off the registration's records —
      // `failureReason: "bad-status"` alone can't distinguish 401
      // (auth expired mid-upload) from 410 (session swept) from 409,
      // and those route to completely different fixes. Best-effort:
      // records may be unavailable post-fail on some Chromium builds.
      let badStatuses: number[] = [];
      try {
        const records = await event.registration.matchAll();
        const statuses = await Promise.all(
          records.map((r) =>
            r.responseReady.then(
              (res) => res.status,
              () => null,
            ),
          ),
        );
        badStatuses = statuses.filter((s): s is number => s !== null && (s < 200 || s >= 300));
      } catch {
        // recordsAvailable false / matchAll unsupported — proceed bare.
      }
      Sentry.captureMessage("sw.bgfetch.fail", {
        level: "warning",
        tags: {
          area: "sw.bgfetch.fail",
          failureReason: event.registration.failureReason || "unknown",
          // First bad status as a tag for facet filtering; full list in extra.
          ...(badStatuses.length > 0 ? { httpStatus: String(badStatuses[0]) } : {}),
        },
        extra: {
          ...regSnapshot(event.registration),
          ...deviceSnapshot(),
          badStatuses: badStatuses.slice(0, 10),
        },
      });
      const reason = event.registration.failureReason || "background fetch failed";
      postBroadcast({
        type: "failed",
        uploadId: event.registration.id,
        error: badStatuses.length > 0 ? `${reason} (HTTP ${badStatuses[0]})` : reason,
        ...(badStatuses.length > 0 ? { status: badStatuses[0] } : {}),
      });
      // One registration failing must not stall the BATCH: chain the
      // next pending row anyway (this row's retry is the page
      // runner's job on resume). Deliberately NOT on
      // backgroundfetchabort — aborts are page-initiated, and that
      // page is alive and driving.
      await chainNextUpload(self);
    })(),
  );
});

// Fires when the user dismisses the BG Fetch notification, the
// browser cancels the registration (Pixel battery optimization,
// quota exhausted, etc.), or the page calls `bgReg.abort()`. Without
// this listener a quietly-aborted registration would just stop
// emitting events and the page-side runner would hit its stuck
// watchdog with no idea why.
self.addEventListener("backgroundfetchabort", (event: BackgroundFetchEvent) => {
  console.warn("[uploads.sw] backgroundfetchabort", regSnapshot(event.registration));
  postBroadcast({
    type: "failed",
    uploadId: event.registration.id,
    error: event.registration.failureReason || "background fetch aborted",
  });
});
