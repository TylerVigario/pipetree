"use client";

import { useState, useEffect, useMemo } from "react";

import type { PipeSystem, PipeType } from "@/lib/enum-metadata";

interface UsePipeIdsOptions {
  projectId: number;
  /** PipeType.lateral or PipeType.branch */
  pipe: PipeType;
  pipeSystem?: PipeSystem;
  propertyId: number | null;
  enabled?: boolean;
}

// Module-level cache — persists across component instances within the session
const idCache = new Map<string, string[]>();

/**
 * Fetches pipe-identifier suggestions (lateralId or branchId) at an address.
 * See `/api/projects/[id]/pipe-ids` and the "ID inheritance" section of
 * docs/entry/access-point-scoping.md.
 */
export function usePipeIds({
  projectId,
  pipe,
  pipeSystem,
  propertyId,
  enabled = true,
}: UsePipeIdsOptions): string[] {
  const cacheKey = useMemo(
    () => [projectId, pipe, pipeSystem, propertyId].join("|"),
    [projectId, pipe, pipeSystem, propertyId],
  );

  const [fetchCount, setFetchCount] = useState(0);

  useEffect(() => {
    if (!enabled || propertyId == null) return;
    if (idCache.has(cacheKey)) return;

    const params = new URLSearchParams({
      pipe,
      propertyId: String(propertyId),
    });
    if (pipeSystem) params.set("pipeSystem", pipeSystem);

    let cancelled = false;
    void fetch(`/api/projects/${projectId}/pipe-ids?${params}`)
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
  }, [cacheKey, enabled, projectId, pipe, pipeSystem, propertyId]);

  void fetchCount;
  if (!enabled || propertyId == null) return [];
  return idCache.get(cacheKey) ?? [];
}
