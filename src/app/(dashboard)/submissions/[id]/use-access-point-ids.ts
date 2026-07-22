"use client";

import { useState, useEffect, useMemo } from "react";

import { PipeType } from "@/lib/enum-metadata";
import type { AccessPointType, PipeSystem } from "@/lib/enum-metadata";

interface UseAccessPointIdsOptions {
  projectId: number;
  /** AccessPointType enum value */
  type: AccessPointType | null;
  /** Pipe tier (PipeType.mainline / .lateral / .branch).
   * Optional — sent for inspection and action entries; omitted for
   * notes (which have no pipe-type dimension). */
  pipe?: PipeType;
  /** Pipe system enum (`PipeSystem.sewer` / `PipeSystem.storm`).
   * Optional — same reasoning as pipe. Notes don't have one. */
  pipeSystem?: PipeSystem;
  propertyId: number | null;
  enabled?: boolean;
}

// Module-level cache — persists across component instances within the session
const idCache = new Map<string, string[]>();

export function useAccessPointIds({
  projectId,
  type,
  pipe,
  pipeSystem,
  propertyId,
  enabled = true,
}: UseAccessPointIdsOptions): string[] {
  const cacheKey = useMemo(
    () => [projectId, type, pipe, pipeSystem, propertyId].join("|"),
    [projectId, type, pipe, pipeSystem, propertyId],
  );

  // Track fetch completions to trigger re-render
  const [fetchCount, setFetchCount] = useState(0);

  useEffect(() => {
    if (!enabled || !type) return;
    if (idCache.has(cacheKey)) return;

    const params = new URLSearchParams({ type });
    if (pipeSystem) params.set("pipeSystem", pipeSystem);
    // Mainline never sends propertyId — MH numbers are project-wide,
    // not address-scoped. Notes (no pipe) do send propertyId
    // when present.
    if (!pipe || pipe !== PipeType.mainline) {
      if (propertyId != null) params.set("propertyId", String(propertyId));
    }

    let cancelled = false;

    void fetch(`/api/projects/${projectId}/access-point-ids?${params}`)
      .then((r) => r.json())
      .then((data: { ids: string[] }) => {
        if (cancelled) return;
        idCache.set(cacheKey, data.ids);
        setFetchCount((c) => c + 1);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [cacheKey, enabled, type, pipe, pipeSystem, projectId, propertyId]);

  // Derive return value from cache — fetchCount ensures re-render after async fetch
  void fetchCount;
  if (!enabled || !type) return [];
  return idCache.get(cacheKey) ?? [];
}
