"use client";

import { useEffect, useRef, useState } from "react";
import { debugLog } from "@/lib/debug-log";

/**
 * Graceful SW update handoff.
 *
 * Three responsibilities:
 *
 *  1. **Trigger update checks.** Browsers (especially iOS Safari)
 *     don't aggressively poll for service worker updates on their
 *     own — without a manual `registration.update()` call the
 *     browser may go hours or days before noticing a new sw.js
 *     even with no-cache headers. We force a check on initial mount
 *     and again every time the PWA returns to the foreground.
 *
 *  2. **Handle the controller swap.** With skipWaiting + clientsClaim
 *     in sw.ts, a newly installed SW takes control of this tab
 *     immediately and fires `controllerchange`. At that moment the
 *     currently-rendered page is still running the old build's main
 *     bundle, which has hardcoded references to route chunks by
 *     their old content hashes. The cache layer holds them fine, but
 *     the in-memory JS is stale and will keep fetching old hashes
 *     until the tab reloads. We reload gracefully:
 *      - If the page is already hidden, reload immediately (invisible)
 *      - If visible, wait for the next visibility-hidden and reload
 *        silently then
 *      - Show a subtle bottom Refresh banner as a foreground fallback
 *
 *  3. **Surface silent registration failures.** If /sw.js throws at
 *     evaluation time (precache conflict, syntax error, bundler
 *     regression), SerwistProvider's register() promise rejects and
 *     the app keeps running — but the user's PWA is pinned to the
 *     last successfully-registered build forever, with no updates.
 *     The default outcome is invisible rot. We check for a
 *     registration after a short grace period and log loudly if none
 *     exists, so the failure shows up in the browser console + Eruda
 *     instead of silently breaking updates for days.
 *
 * Together: deploys land within seconds of the user re-opening the
 * PWA, and the swap happens without yanking them mid-task.
 */
export function ServiceWorkerUpdater() {
  const [showBanner, setShowBanner] = useState(false);
  const reloaded = useRef(false);

  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    // Mirror SerwistProvider's `disable` flag in app/layout.tsx — in dev
    // the SW is intentionally never registered, so the registration
    // watchdog (responsibility #3) would fire a misleading "did not
    // register" error on every page load. Update checks and the swap
    // banner are equally pointless when there's no SW in flight.
    if (process.env.NODE_ENV === "development") return;

    // Throttle visibility-foreground checks. The cold-mount check
    // (below, unconditional) is the primary update mechanism — every
    // time the user opens the PWA they get a fresh check immediately.
    // The visibility-foreground check only matters for users who keep
    // the PWA open and tab between apps without closing it; for those,
    // catching a deploy within ~30 minutes of returning to the app is
    // plenty fast given the typical bursty deploy cadence (a few per
    // day for a few days, then quiet for weeks). Tighter throttles
    // mostly just generate /sw.js noise during quiet periods.
    const FOREGROUND_CHECK_THROTTLE_MS = 30 * 60 * 1000; // 30 minutes
    let lastCheckedAt = 0;

    const doReload = () => {
      if (reloaded.current) return;
      reloaded.current = true;
      window.location.reload();
    };

    const checkForUpdate = () => {
      lastCheckedAt = Date.now();
      void navigator.serviceWorker.getRegistration().then((reg) => {
        // .update() forces a fresh fetch of /sw.js. If the bytes differ
        // from the installed SW, the browser kicks off the install →
        // activate → controllerchange flow.
        reg?.update().catch(() => {
          /* offline or transient — try again next visibility-foreground */
        });
      });
    };

    const onControllerChange = () => {
      // If the user is away right now, swap the bundle invisibly.
      if (document.visibilityState === "hidden") {
        doReload();
        return;
      }
      // Otherwise, show the banner AND arm visibilitychange for a silent
      // background reload whenever the user next steps away.
      setShowBanner(true);
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        // PWA returned to foreground — check for a new SW, but only if
        // it's been at least a minute since the last check.
        if (Date.now() - lastCheckedAt >= FOREGROUND_CHECK_THROTTLE_MS) {
          checkForUpdate();
        }
      } else if (showBanner) {
        // PWA went to background and we have a pending update — swap now.
        doReload();
      }
    };

    // Initial check on mount — always runs, no throttle.
    checkForUpdate();

    // Silent-registration-failure guard. See responsibility #3 in the
    // file-level comment. 5s is enough headroom for SerwistProvider
    // to finish its async register() call on a cold load (typical is
    // <1s; this covers slow devices + cold starts).
    const registrationGraceTimer = setTimeout(() => {
      void navigator.serviceWorker.getRegistration().then((reg) => {
        if (reg) return;
        const msg =
          "Service worker did not register. Auto-updates disabled until this is resolved.";
        console.error(`[sw] ${msg}`);
        debugLog("sw", msg);
      });
    }, 5_000);

    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearTimeout(registrationGraceTimer);
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [showBanner]);

  if (!showBanner) return null;

  return (
    <div
      className="fixed left-1/2 -translate-x-1/2 bottom-20 lg:bottom-4 z-50 flex items-center gap-3 rounded-full bg-[#1e3a5f] text-white px-4 py-2 shadow-lg text-sm font-medium safe-area-mb"
      role="status"
      aria-live="polite"
    >
      <span>New version available</span>
      <button
        type="button"
        onClick={() => window.location.reload()}
        className="rounded-full bg-white/15 hover:bg-white/25 px-3 py-1 text-xs font-semibold transition-colors"
      >
        Refresh
      </button>
    </div>
  );
}
