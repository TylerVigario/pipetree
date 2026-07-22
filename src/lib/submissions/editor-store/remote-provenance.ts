"use client";

/**
 * sessionStorage persistence for the store's `remoteEntryIds`
 * provenance ledger — see the field's docstring in types.ts.
 *
 * Why sessionStorage (not localStorage): the ledger means "entries
 * that arrived from elsewhere while THIS tab was watching." A new
 * tab/device legitimately has no such knowledge and starts empty —
 * persisting across tabs would claim knowledge the tab never had.
 * Same-tab reloads (PWA refresh mid-shift) keep the exclusion alive,
 * which is the case that matters: the operator is mid-sequence and a
 * colleague's earlier synced-in entry must stay out of carryforward.
 *
 * Best-effort throughout — privacy modes and quota failures degrade
 * to the fresh-tab behavior, never throw into the editor.
 */

function keyFor(submissionId: number): string {
  return `pipetree.remote-entries.${submissionId}`;
}

export function readPersistedRemoteEntryIds(submissionId: number): Set<number> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.sessionStorage.getItem(keyFor(submissionId));
    if (!raw) return new Set();
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((v): v is number => typeof v === "number"));
  } catch {
    return new Set();
  }
}

export function persistRemoteEntryIds(submissionId: number, ids: Set<number>): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(keyFor(submissionId), JSON.stringify([...ids]));
  } catch {
    // Quota / privacy mode — the in-memory set still works for this
    // page's lifetime; only reload continuity is lost.
  }
}
