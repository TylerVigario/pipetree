"use client";

/**
 * Tab filter / sort / search / page state mirrored to the URL query string, so
 * it survives a refresh, a shared link, AND browser back/forward — instead of
 * resetting to defaults the way plain `useState` did (every in-tab control was
 * lost on reload; only `?tab=` persisted).
 *
 * Read side: the value is derived LIVE from `useSearchParams()` every render,
 * NOT seeded once. So when the URL changes underneath us — our own write
 * below, or browser back/forward landing back on this page — the value tracks
 * it. SSR-consistent on this dynamic, auth-gated route; no hydration mismatch.
 *
 * Write side: `window.history.replaceState(null, "", "?…")` — the exact form
 * Next's App Router integrates with: it updates the URL and re-syncs
 * `useSearchParams` WITHOUT a server round-trip (no refetch per filter click),
 * and keeps the router's own history in sync so back/forward restores the
 * filtered URL. An earlier revision seeded `useState` once and called
 * `replaceState(window.history.state, "", <URL object>)`; passing the stale
 * router state + a non-string URL broke that sync, so returning to the page
 * via the browser Back button dropped the filters. Reading live + writing the
 * documented `(null, "", string)` form is what fixes it.
 *
 * `replaceState`, not `pushState`: a filter click shouldn't push a history
 * entry per keystroke. Back/forward steps across real navigations (drilling
 * into an entry's source and back, say), restoring whatever filter URL was
 * current — which `useSearchParams` then reflects.
 *
 * Cross-tab safety: param keys are generic (`q` / `filter` / `sort` / `page`),
 * but each tab parses against its OWN valid set and falls back to the default,
 * so a value only meaningful on one tab can't leak onto another (and switching
 * tabs via the nav drops the query anyway).
 */

import { useCallback } from "react";
import { useSearchParams } from "next/navigation";

/**
 * Core primitive. `parse` maps the raw param (or null when absent) to a typed
 * value; `serialize` maps a value back to its param string, or null to drop
 * the param entirely (used to keep default values out of the URL).
 */
export function useUrlState<T>(
  key: string,
  parse: (raw: string | null) => T,
  serialize: (value: T) => string | null,
): readonly [T, (next: T) => void] {
  const searchParams = useSearchParams();
  const value = parse(searchParams.get(key));

  const set = useCallback(
    (next: T) => {
      const params = new URLSearchParams(window.location.search);
      const raw = serialize(next);
      if (raw === null) params.delete(key);
      else params.set(key, raw);
      const qs = params.toString();
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`,
      );
    },
    [key, serialize],
  );

  return [value, set] as const;
}

/** Free-text param. Empty string drops the param. */
export function useUrlString(key: string, fallback = ""): readonly [string, (v: string) => void] {
  return useUrlState(
    key,
    (raw) => raw ?? fallback,
    (v) => (v && v !== fallback ? v : null),
  );
}

/** Closed-set param validated against `valid`; anything else → `fallback`. The
 *  fallback (default) value is kept out of the URL. */
export function useUrlEnum<T extends string>(
  key: string,
  valid: readonly T[],
  fallback: T,
): readonly [T, (v: T) => void] {
  const allowed = new Set<string>(valid);
  return useUrlState<T>(
    key,
    (raw) => (raw !== null && allowed.has(raw) ? (raw as T) : fallback),
    (v) => (v === fallback ? null : v),
  );
}

/** 1-based page index. Page 1 (the default) is kept out of the URL. */
export function useUrlPage(key = "page"): readonly [number, (v: number) => void] {
  return useUrlState<number>(
    key,
    (raw) => {
      const n = Number(raw);
      return Number.isInteger(n) && n >= 1 ? n : 1;
    },
    (v) => (v <= 1 ? null : String(v)),
  );
}
