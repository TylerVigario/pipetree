"use client";

/**
 * Project-scoped Property cache — the client-side index of every address
 * already resolved in a project. Loaded once per project (from
 * `GET /api/projects/[id]/properties`) and shared by all `AddressInput`
 * instances in the editor via context, so the N address fields don't each
 * re-fetch.
 *
 * Two jobs:
 *  1. Local-first autocomplete. Crossbore inspection means dense, repeated
 *     addresses within one project; `search()` answers those from memory so
 *     the picker never hits Google for an address the project already knows.
 *  2. (Forthcoming) display source for propertyId-only form state —
 *     `byId()` is exposed for that, so the form can hold just a propertyId and
 *     read its address text from here.
 *
 * Staleness is acceptable: a property another operator adds concurrently isn't
 * in this session's cache until reload, but Google remains the fallback for
 * anything not found locally, and `add()` keeps the cache consistent with
 * addresses resolved in THIS session.
 *
 * No provider mounted → `useProjectPropertyCache()` returns a no-op (empty
 * search), so `AddressInput` degrades to Google-only rather than breaking.
 */

import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { z } from "zod";
import type { projectPropertiesResponseSchema } from "@/lib/schemas/project";

export type CachedProperty = z.infer<typeof projectPropertiesResponseSchema>[number];

interface ProjectPropertyCache {
  /** Known project addresses matching `query` (all query tokens present in
   *  "<houseNumber> <streetName>", case-insensitive), best-effort ordered,
   *  capped at `limit`. Empty when nothing matches or the cache is unloaded. */
  search: (query: string, limit?: number) => CachedProperty[];
  /** Resolved property by id — display source for propertyId-only state.
   *  Accepts null (the unresolved form-state case) and returns undefined. */
  byId: (propertyId: number | null) => CachedProperty | undefined;
  /** Insert a property resolved this session so subsequent local-first
   *  lookups find it without a reload. Idempotent by id. */
  add: (property: CachedProperty) => void;
}

const NOOP: ProjectPropertyCache = {
  search: () => [],
  byId: () => undefined,
  add: () => {},
};

const Ctx = createContext<ProjectPropertyCache>(NOOP);

/** Stable empty default for `liveProperties` so omitting the prop doesn't feed
 *  the value `useMemo` a fresh array each render (which would churn the context
 *  value and re-render consumers). */
const NO_LIVE_PROPERTIES: CachedProperty[] = [];

export function useProjectPropertyCache(): ProjectPropertyCache {
  return useContext(Ctx);
}

/**
 * Known project addresses matching `query`: every whitespace-separated query
 * token must appear (case-insensitive) in the property's
 * "<houseNumber> <streetName>". Token-AND (not prefix) so "main 123" and
 * "123 main" both match. Empty/whitespace query → no matches. Capped at
 * `limit`. Pure + exported so the matching is unit-tested without a render.
 */
export function matchProperties(
  properties: CachedProperty[],
  query: string,
  limit = 6,
): CachedProperty[] {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const out: CachedProperty[] = [];
  for (const p of properties) {
    const haystack = `${p.houseNumber} ${p.streetName}`.toLowerCase();
    if (tokens.every((t) => haystack.includes(t))) {
      out.push(p);
      if (out.length >= limit) break;
    }
  }
  return out;
}

export function ProjectPropertyCacheProvider({
  projectId,
  liveProperties = NO_LIVE_PROPERTIES,
  children,
}: {
  projectId: number;
  /** Properties the caller already holds *live* — e.g. the submission editor's
   *  entries + taps, kept current by the change-stream. These take precedence
   *  over the fetched snapshot in `byId`, so edit-time display is both
   *  fetch-independent (no dependency on the `/properties` call succeeding) and
   *  reflects DB corrections as they arrive, with no separate property channel.
   *  The fetch then only supplements autocomplete with project addresses this
   *  caller doesn't already have (other submissions, not-yet-saved picks). */
  liveProperties?: CachedProperty[];
  children: React.ReactNode;
}) {
  // Loaded data is tagged with the project it was fetched for. Staleness is
  // *derived* (not synced via an effect): when `loaded.projectId` doesn't match
  // the current prop, `properties` is empty — so a project switch never shows
  // the previous project's addresses, and a failed refetch can't surface a
  // wrong-project propertyId on a cache hit (the cache just reads empty →
  // Google fallback). setState happens only in the async resolve / `add`.
  const [loaded, setLoaded] = useState<{ projectId: number; rows: CachedProperty[] }>({
    projectId,
    rows: [],
  });

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/projects/${projectId}/properties`)
      .then((res) => (res.ok ? (res.json() as Promise<CachedProperty[]>) : []))
      .then((rows) => {
        if (!cancelled) setLoaded({ projectId, rows });
      })
      .catch(() => {
        // Local-first is an optimization; on failure the picker just falls
        // back to Google-only. No error surfaced.
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const value = useMemo<ProjectPropertyCache>(() => {
    // Derive staleness here (not as an outer const) so the memo deps stay the
    // stable `loaded` / `projectId` refs rather than a fresh array each render.
    const fetched = loaded.projectId === projectId ? loaded.rows : [];
    // Merge fetched-snapshot ∪ live (caller-held) properties, live last so it
    // wins by id — it's change-stream-current where the fetch is a snapshot.
    const merged = new Map([...fetched, ...liveProperties].map((p) => [p.id, p]));
    const rows = [...merged.values()];
    return {
      search: (query, limit) => matchProperties(rows, query, limit),
      byId: (id) => (id == null ? undefined : merged.get(id)),
      add: (property) =>
        setLoaded((prev) =>
          prev.projectId !== projectId || prev.rows.some((p) => p.id === property.id)
            ? prev
            : { projectId, rows: [...prev.rows, property] },
        ),
    };
  }, [loaded, projectId, liveProperties]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
