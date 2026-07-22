"use client";

/**
 * React hooks exposing upload-queue state.
 *
 *   - `useUploadStatus()` — global view across all in-flight uploads.
 *     Drives the wake-lock and the pending-uploads pill.
 *   - `useUploadStatusForScope({ submissionId, scope, scopeId })` —
 *     scope-filtered view. Per-entry / per-submission consumers (the
 *     photo strip on a SubmissionEntry, the file list on the
 *     attachments step) use this to render placeholders for in-flight
 *     uploads even after a page refresh, when the form's
 *     `uploadAndAwait` Promise context is gone but the queue is still
 *     working through IDB rows from the previous session.
 *
 * Both hooks subscribe to the queue's `subscribe()` API. The global
 * one rolls events into `{ activeCount, items }`; the scoped one
 * additionally calls back on completion so the consumer can graft
 * the resulting attachment into its own state.
 *
 * On mount, both seed from IDB so a freshly-loaded page shows
 * resumed uploads immediately, instead of waiting for the runner to
 * emit its first progress event.
 */

import { useEffect, useRef, useState } from "react";
import type { AttachmentCategory } from "@/lib/enum-metadata";
import { listBySubmission, listItems } from "./db";
import { subscribe } from "./queue";
import type {
  UploadCompleteResponse,
  UploadEvent,
  UploadQueueItem,
  UploadScope,
  UploadStatus as UploadStatusKind,
} from "./types";

export interface UploadStatusItem {
  localId: string;
  fileName: string;
  progress: number; // 0..1
  status: UploadStatusKind;
  error?: string;
}

export interface UploadStatus {
  activeCount: number;
  items: UploadStatusItem[];
}

const EMPTY: UploadStatus = { activeCount: 0, items: [] };

export function useUploadStatus(): UploadStatus {
  const [status, setStatus] = useState<UploadStatus>(EMPTY);

  useEffect(() => {
    let cancelled = false;
    const items = new Map<string, UploadStatusItem>();

    const flush = () => {
      const list = Array.from(items.values());
      setStatus({ activeCount: list.length, items: list });
    };

    // Seed from IDB so a reloaded page reflects any rows the previous
    // session left in flight. Filenames come from the persisted Blob.
    // Deferred past first paint via requestIdleCallback — opening IDB
    // mid-hydration competes for the main thread and on dev-Windows
    // appears to stretch the page's "loading" state by seconds. The
    // typical case is an empty queue and `subscribe()` events drive
    // every meaningful UI update anyway; the IDB seed only matters
    // for the rare reload-mid-upload case, where a brief delay is
    // imperceptible.
    const idle =
      typeof window !== "undefined" && "requestIdleCallback" in window
        ? (cb: () => void) => window.requestIdleCallback(cb, { timeout: 1000 })
        : (cb: () => void) => setTimeout(cb, 0);
    idle(() => {
      if (cancelled) return;
      void listItems().then((rows) => {
        if (cancelled) return;
        for (const row of rows) {
          items.set(row.localId, {
            localId: row.localId,
            fileName: row.fileName,
            progress: row.totalChunks ? row.chunksUploaded.length / row.totalChunks : 0,
            status: row.status === "completing" ? "completing" : row.status,
            error: row.lastError ?? undefined,
          });
        }
        flush();
      });
    });

    const off = subscribe((event: UploadEvent) => {
      if (event.status === "complete" || event.status === "cancelled") {
        items.delete(event.localId);
        flush();
        return;
      }
      const cur = items.get(event.localId);
      items.set(event.localId, {
        localId: event.localId,
        fileName: cur?.fileName ?? "Upload",
        progress: event.status === "uploading" ? event.progress : (cur?.progress ?? 0),
        status: event.status,
        error: event.error,
      });
      flush();
    });

    return () => {
      cancelled = true;
      off();
    };
  }, []);

  return status;
}

// ---------------------------------------------------------------------------
// Scoped status — for per-entry / per-submission consumers
// ---------------------------------------------------------------------------

export interface ScopedUploadStatus {
  localId: string;
  fileName: string;
  /** Carries through so consumers can group placeholders into the
   *  right category section (e.g. "Map" vs "JSA" on the attachments
   *  step, or per AttachmentCategory on the entry photo strip). */
  category: AttachmentCategory;
  progress: number;
  status: UploadStatusKind;
  error?: string;
}

export interface UseUploadStatusForScopeOptions {
  submissionId: number;
  scope: UploadScope;
  scopeId: number | null;
  /** Called when a queued upload that matches this scope finishes
   *  successfully. The consumer typically grafts `attachment` into
   *  its local state — that's how a "completed mid-refresh" upload
   *  surfaces in the photo strip without waiting for a parent
   *  re-fetch. Dedupe by `attachment.id` if the consumer also
   *  receives the attachment via an in-flight `uploadAndAwait`. */
  onComplete?: (attachment: UploadCompleteResponse) => void;
}

function projectRow(row: UploadQueueItem): ScopedUploadStatus {
  return {
    localId: row.localId,
    fileName: row.fileName,
    category: row.category,
    progress: row.totalChunks ? row.chunksUploaded.length / row.totalChunks : 0,
    status: row.status,
    error: row.lastError ?? undefined,
  };
}

export function useUploadStatusForScope(
  opts: UseUploadStatusForScopeOptions,
): ScopedUploadStatus[] {
  const [items, setItems] = useState<ScopedUploadStatus[]>([]);
  const onCompleteRef = useRef(opts.onComplete);
  // Keep the ref pointed at the latest callback without invalidating
  // the main effect on every render — consumers typically pass an
  // inline arrow that changes identity each pass.
  useEffect(() => {
    onCompleteRef.current = opts.onComplete;
  });

  const { submissionId, scope, scopeId } = opts;

  useEffect(() => {
    let cancelled = false;
    // Sync mirror of the localIds currently in `items`. Used by the
    // event listener to decide between "patch inline" and "refresh to
    // discover this new row's metadata" without reading React state
    // from inside a state updater — updaters must be pure (StrictMode
    // calls them twice in dev), and `void refresh()` inside one would
    // fire two concurrent IDB reads on every progress tick for an
    // unknown row.
    const known = new Set<string>();
    // Request-coalescing single-flight via a shared in-flight promise
    // — the canonical pattern used by React Query, SWR, et al. While
    // an IDB read is mid-flight, concurrent callers receive the same
    // promise and await the same result; no extra IDB reads pile up
    // for a burst of new-row events. The promise nulls itself in
    // `finally` so the next request after resolution starts a fresh
    // read against current IDB state.
    let refreshPromise: Promise<void> | null = null;

    const refresh = (): Promise<void> => {
      if (refreshPromise) return refreshPromise;
      refreshPromise = (async () => {
        try {
          const rows = await listBySubmission(submissionId);
          if (cancelled) return;
          const filtered = rows
            .filter((r) => r.scope === scope && r.scopeId === scopeId)
            .sort((a, b) => a.createdAt - b.createdAt);
          known.clear();
          for (const r of filtered) known.add(r.localId);
          setItems(filtered.map(projectRow));
        } finally {
          refreshPromise = null;
        }
      })();
      return refreshPromise;
    };

    void refresh();

    // Scope filter derived from the event payload itself — the queue
    // carries `submissionId` / `scope` / `scopeId` on every event so
    // we don't need to read IDB to decide whether an event is in
    // scope. The prior matched-set design raced with fast uploads: a
    // `complete` broadcast arriving before the listener's first
    // refresh resolved saw `matched` empty, skipped `onComplete`, and
    // left the photo strip stale until a page refresh.
    const inScope = (event: UploadEvent) =>
      event.submissionId === submissionId && event.scope === scope && event.scopeId === scopeId;

    const off = subscribe((event: UploadEvent) => {
      if (!inScope(event)) return;

      if (event.status === "complete") {
        if (event.attachment) {
          onCompleteRef.current?.(event.attachment);
        }
        // Synchronously drop the localId from local state so the
        // InFlightFileRow / InFlightThumb stops rendering on the
        // same React tick that the consumer's `setFiles` /
        // `setPhotos` adds the saved-row. An async `refresh()` here
        // would leave a multi-frame window where both render —
        // visible as "2x" duplicates during a busy upload session.
        known.delete(event.localId);
        setItems((prev) => prev.filter((i) => i.localId !== event.localId));
        return;
      }
      if (event.status === "cancelled") {
        known.delete(event.localId);
        setItems((prev) => prev.filter((i) => i.localId !== event.localId));
        return;
      }
      // In-progress event for an upload in our scope. Patch inline if
      // we already know about the row; otherwise kick a refresh to
      // pick up its metadata (fileName, category — not on the
      // event). The `known` membership check is the sync gate (kept
      // outside the updater so updaters stay pure), and the shared
      // `refreshPromise` coalesces concurrent calls so a burst of
      // new-row events triggers a single IDB read.
      if (!known.has(event.localId)) {
        void refresh();
        return;
      }
      const status: UploadStatusKind = event.status;
      const localId = event.localId;
      const progress = event.progress;
      const error = event.error;
      setItems((prev) =>
        prev.map((i) =>
          i.localId === localId
            ? {
                ...i,
                progress: status === "uploading" ? progress : i.progress,
                status,
                error,
              }
            : i,
        ),
      );
    });

    return () => {
      cancelled = true;
      off();
    };
  }, [submissionId, scope, scopeId]);

  return items;
}
