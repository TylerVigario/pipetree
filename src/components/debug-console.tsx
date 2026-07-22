"use client";

/**
 * On-device devtools panel for iOS/mobile debugging. We can't plug
 * field operator phones into a Mac to use Safari Remote Inspector,
 * so Eruda gives us a floating console + network + elements panel
 * that renders on the phone itself.
 *
 * Activation surfaces (four layered, all driven off the same
 * localStorage flag so they stay in sync):
 *
 *   1. UI toggle             — "Debug console" menu item in the
 *                              desktop user dropdown and the mobile
 *                              hamburger menu (see `useDebugConsoleEnabled`).
 *                              Primary surface; the URL trick is the
 *                              fallback for when the operator is
 *                              looking at a broken page where the nav
 *                              isn't reachable.
 *   2. Query param `?debug=1` — writes the flag + enables
 *      Query param `?debug=0` — removes the flag + disables
 *   3. Auto-expiry via TTL    — flag carries `setAt`; stale reads
 *                               (>6h) are auto-cleared on mount so a
 *                               long-forgotten activation doesn't
 *                               persist indefinitely.
 *   4. Session gate           — this component only renders in the
 *                               dashboard layout, which already
 *                               requires a logged-in session.
 *
 * Uses localStorage (not sessionStorage) — iOS PWA kills the
 * standalone process aggressively, which wipes sessionStorage
 * mid-debug. localStorage survives that, and the TTL keeps it
 * from persisting forever.
 *
 * All surfaces converge on `initEruda()` / `destroyEruda()` so the
 * state is centralized; the toggle, the URL param, and the mount-time
 * activation all call the same primitives.
 */

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useSearchParams } from "next/navigation";

const FLAG_KEY = "debug:eruda";
const TTL_MS = 6 * 60 * 60 * 1000;
/** Same-tab notification channel — `storage` events only fire on
 *  OTHER tabs, so we dispatch a custom event for this-tab subscribers
 *  to react when the toggle or URL param flips the flag. */
const TOGGLE_EVENT = "debug-console:change";

interface FlagPayload {
  setAt: number;
}

function readFlag(): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    const raw = localStorage.getItem(FLAG_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw) as FlagPayload;
    if (Date.now() - parsed.setAt > TTL_MS) {
      localStorage.removeItem(FLAG_KEY);
      return false;
    }
    return true;
  } catch {
    localStorage.removeItem(FLAG_KEY);
    return false;
  }
}

function writeFlag() {
  localStorage.setItem(FLAG_KEY, JSON.stringify({ setAt: Date.now() } satisfies FlagPayload));
}

function clearFlag() {
  localStorage.removeItem(FLAG_KEY);
}

/** Dynamically import eruda + its orientation plugin (~40kB total)
 *  and initialize the panel. No-op if already initialized — eruda
 *  attaches itself to `window.eruda`, so we use that as the guard. */
async function initEruda(): Promise<void> {
  type ErudaModule = { init: () => void; add: (plugin: unknown) => void };
  const [erudaMod, orientMod] = await Promise.all([
    import("eruda") as Promise<{ default: ErudaModule }>,
    import("eruda-orientation"),
  ]);
  const g = window as unknown as { eruda?: unknown };
  if (g.eruda) return;
  erudaMod.default.init();
  erudaMod.default.add(orientMod.default);
}

/** Tear down eruda if it was running. `destroy()` restores the page's
 *  original state (removes the panel DOM, unhooks console patches, etc.). */
function destroyEruda(): void {
  const g = window as unknown as { eruda?: { destroy?: () => void } };
  g.eruda?.destroy?.();
}

/**
 * `useSyncExternalStore` subscribe callback — wires both the
 * same-tab `debug-console:change` event (dispatched from `toggle()`
 * below + from the URL-param branch) and the cross-tab `storage`
 * event (fires on other tabs when this tab writes localStorage).
 * Hoisted out of the hook so the function identity is stable
 * across renders, which lets React's tearing-detection logic
 * actually work.
 */
function subscribeToFlag(callback: () => void): () => void {
  const onSameTab = () => callback();
  const onStorage = (e: StorageEvent) => {
    if (e.key === FLAG_KEY) callback();
  };
  window.addEventListener(TOGGLE_EVENT, onSameTab);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(TOGGLE_EVENT, onSameTab);
    window.removeEventListener("storage", onStorage);
  };
}

/** Server snapshot — eruda is a client-only concern; on the server
 *  there's no localStorage and the toggle is never active. */
function getServerFlagSnapshot(): boolean {
  return false;
}

/**
 * Reactive hook for the debug-console state. Returns
 * `[enabled, toggle]`. Use in any menu / toggle UI that needs to
 * show + flip the eruda activation state. Stays in sync with the
 * URL-param path (same-tab via custom event) and with other tabs
 * (via `storage` event). Built on `useSyncExternalStore` so the
 * SSR snapshot is sound and React doesn't warn about cascading
 * setState-in-effect.
 */
export function useDebugConsoleEnabled(): [boolean, () => void] {
  const enabled = useSyncExternalStore(subscribeToFlag, readFlag, getServerFlagSnapshot);

  const toggle = useCallback(() => {
    if (readFlag()) {
      clearFlag();
      destroyEruda();
    } else {
      writeFlag();
      void initEruda();
    }
    window.dispatchEvent(new Event(TOGGLE_EVENT));
  }, []);

  return [enabled, toggle];
}

export function DebugConsole() {
  const searchParams = useSearchParams();
  const debugParam = searchParams.get("debug");

  useEffect(() => {
    if (debugParam === "1") {
      writeFlag();
      void initEruda();
      window.dispatchEvent(new Event(TOGGLE_EVENT));
      return;
    }
    if (debugParam === "0") {
      clearFlag();
      destroyEruda();
      window.dispatchEvent(new Event(TOGGLE_EVENT));
      return;
    }

    // Mount-time activation when the flag was already set on a prior
    // session and is still inside the TTL. No event dispatch needed —
    // any toggle UIs on the page read the flag on their own mount.
    if (readFlag()) void initEruda();
  }, [debugParam]);

  return null;
}
