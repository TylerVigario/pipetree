"use client";

/**
 * Mounts the upload-queue resume hooks + the foreground Wake Lock.
 *
 * Resume signals (kick the queue runner):
 *
 *   - mount: pick up any rows the previous session left behind
 *     (page closed mid-upload, browser killed, etc.).
 *   - visibilitychange → visible: iOS Safari suspends the JS context
 *     while the PWA is backgrounded. On return-to-foreground, resume.
 *   - online: a connection drop pauses chunk PUTs; on reconnect, retry.
 *
 * Wake Lock holds the screen on while the queue has work AND the page
 * is visible — covers the "operator left the phone awake watching the
 * upload bar" case. Doesn't help app-switching (the lock auto-releases
 * when the document hides), but combined with the resume hooks it
 * means an in-foreground upload won't stall on an auto-lock timer.
 *
 * No props, no UI — it's a side-effect-only mount near the root of
 * the app. See docs/platform/resumable-uploads.md "Lifecycle".
 */

import { useEffect, useRef } from "react";
import { installBlackBoxLifecycle, runCrashDetector } from "@/lib/uploads/black-box";
import { kick, reconcileGoneSessions } from "@/lib/uploads/queue";
import { useUploadStatus } from "@/lib/uploads/use-upload-status";

export function UploadResume() {
  const { activeCount } = useUploadStatus();
  const wakeLockRef = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    // Defer the initial kick past hydration. `kick()` synchronously
    // opens IndexedDB and walks the queue rows; doing that during the
    // mount-effect commit phase means hydration races with IDB I/O
    // and the rest of the page (polling, image fetches) waits behind
    // it. requestIdleCallback yields to first paint and any pending
    // user input first; falls back to `setTimeout` on Safari.
    const idle =
      "requestIdleCallback" in window
        ? (cb: () => void) => window.requestIdleCallback(cb, { timeout: 1000 })
        : (cb: () => void) => window.setTimeout(cb, 0);
    // Kick the runner AND reconcile orphaned BG-Fetch rows. Reconcile
    // covers the case where the SW finalized server-side but the
    // page-side runner / broadcast never got a chance to clean up
    // the IDB row — see `reconcileGoneSessions` for the failure modes
    // it closes. They run independently; one isn't a substitute for
    // the other. The runner advances active uploads; reconcile
    // cleans up corpses.
    idle(() => {
      // Crash detector first: it reads the PREVIOUS context's sentinel
      // + journal tail before this session's runner starts writing its
      // own. See black-box.ts — this is what turns a renderer kill
      // (invisible to Sentry) into an `upload.crash-detected` event.
      runCrashDetector();
      installBlackBoxLifecycle();
      kick();
      void reconcileGoneSessions();
    });

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        kick();
        void reconcileGoneSessions();
      }
    };
    const onOnline = () => {
      kick();
      void reconcileGoneSessions();
    };

    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  // Wake Lock — re-request whenever (a) the queue gains work or
  // (b) the page returns to visible while work is pending. The lock
  // auto-releases when the document becomes hidden; we don't need to
  // release it explicitly there.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    if (activeCount === 0) {
      void wakeLockRef.current?.release();
      wakeLockRef.current = null;
      return;
    }

    const acquire = async () => {
      if (document.visibilityState !== "visible") return;
      if (wakeLockRef.current) return;
      try {
        wakeLockRef.current = await navigator.wakeLock.request("screen");
        wakeLockRef.current.addEventListener("release", () => {
          // Browser auto-released (typically on hide). Drop the ref so
          // the next visible event re-acquires.
          wakeLockRef.current = null;
        });
      } catch {
        // Permission denied or transient failure. The upload still
        // proceeds; the lock is a UX nicety, not load-bearing.
      }
    };

    void acquire();

    const onVisible = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [activeCount]);

  return null;
}
