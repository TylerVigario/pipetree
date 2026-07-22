"use client";

/**
 * Shared core for the two attachment surfaces in the submission editor —
 * the entry/draft photo modal (`entry-attachments.tsx`) and the
 * submission-scope step (`attachments-step.tsx`). Both surfaces drive
 * the same upload queue, both dispatch into the same editor store,
 * both consume `useUploadStatusForScope`. Without a shared hook these
 * mechanics duplicated ~150 lines per consumer; small drifts (one path
 * deduping by attachment.id, the other forgetting; one path returning
 * a structured success/failure split, the other a plain throw) made
 * each parallel edit a chance to break the other.
 *
 * What stays in each consumer: the UI itself. Modal vs full-page list,
 * compact thumbs vs file rows with metadata, banner-style aggregate
 * progress vs per-row progress bars — those are real presentation
 * differences and force-merging them with flags creates worse code than
 * the duplication this hook replaces. The hook only owns the queue
 * interaction, the store dispatch, the in-flight surfacing, and the
 * delete round-trip.
 */

import { useCallback, useMemo, useRef, useState } from "react";
import type { AttachmentCategory } from "@/lib/enum-metadata";
import { useSubmissionDispatch } from "@/lib/submissions/editor-store";
import type { AttachmentScope } from "@/lib/submissions/editor-store";
import type { DraftAttachment } from "@/lib/submissions/draft-types";
import { collectCaptureMetadata, type CaptureSource } from "@/lib/photo-capture/collect-metadata";
import { normalizeFileForUpload } from "@/lib/files/normalize-file";
import { uploadAndAwait } from "@/lib/uploads/queue";
import { useUploadStatusForScope, type ScopedUploadStatus } from "@/lib/uploads/use-upload-status";
import type { UploadCompleteResponse } from "@/lib/uploads/types";

/** Where this slot writes attachments to. The kind discriminates which
 *  scoped id the upload init carries (entryId for finalized entries,
 *  draftId for drafts in progress, neither for submission-scope). */
export type AttachmentTarget =
  | { kind: "submission"; submissionId: number }
  | { kind: "entry"; submissionId: number; entryId: number }
  | { kind: "draft"; submissionId: number; draftId: number };

interface UseAttachmentSlotResult {
  /** In-flight upload rows scoped to this target — items the queue
   *  is mid-uploading from another mount, or this mount before the
   *  optimistic UI catches up. Render placeholder thumbs / rows
   *  off this. */
  inFlight: ScopedUploadStatus[];
  /** Last error from `uploadFiles` or `deleteAttachment`. Both
   *  setters expose so consumers can clear on dismiss / retry. */
  error: string | null;
  setError: (msg: string | null) => void;
  /** Enqueue + await the parallel upload of `files` against the
   *  given category. Each file is normalized + image-metadata
   *  collected (skipped for non-image MIME). `onFileProgress` fires
   *  with `(fileIndex, fraction)` so consumers can update per-file
   *  optimistic UI; the queue's listener-system also surfaces the
   *  same fraction via `inFlight` for cross-mount rows. Returns a
   *  `{ succeeded, failed }` split so the caller can decide between
   *  "swallow individual failures" and "show banner on any failure"
   *  without needing two error channels. */
  uploadFiles: (
    category: AttachmentCategory,
    files: File[],
    source: CaptureSource,
    onFileProgress?: (fileIndex: number, fraction: number) => void,
    /** Called as each file's upload settles (either resolved with an
     *  Attachment or rejected with an error). Lets consumers release
     *  per-file optimistic-preview resources (revoke blob URLs,
     *  drop placeholder rows) immediately, without waiting for the
     *  whole batch to finish. Critical for parallel image uploads on
     *  iOS PWAs: a 12-MP photo's blob-URL preview holds a ~50 MB
     *  decoded bitmap; two of those plus a third allocation on
     *  success-path render is enough to trip the OS memory-pressure
     *  killer. */
    onFileSettled?: (fileIndex: number) => void,
  ) => Promise<{ succeeded: UploadCompleteResponse[]; failed: string[] }>;
  /** Delete via `DELETE /api/attachments/{id}` (server hard-deletes
   *  + audits; the dispatch here removes the row from the in-memory
   *  store). Returns true on success, false on failure (also writes
   *  to `error`). Duplicate-request guarded: a second call for an id
   *  already in `deletingIds` is a no-op returning false — the
   *  double-tap class that 500'd in prod (2026-06-11). */
  deleteAttachment: (attachmentId: number) => Promise<boolean>;
  /** Ids with a DELETE in flight. Consumers disable the delete
   *  affordance and render a busy cue off this — tapping delete must
   *  visibly DO something or operators tap again. */
  deletingIds: Set<number>;
}

export function useAttachmentSlot(target: AttachmentTarget): UseAttachmentSlotResult {
  const dispatch = useSubmissionDispatch();
  const [error, setError] = useState<string | null>(null);

  // Target → editor-store scope shape, memoized so the dispatch
  // identity is stable across renders (the
  // `attachmentUploaded` / `attachmentDeleted` actions take a
  // discriminated union and the scope object identity affects
  // referential checks downstream — though the reducer treats it
  // value-wise, the memoization still avoids needless dispatches).
  const scope: AttachmentScope = useMemo(() => {
    if (target.kind === "submission") return { kind: "submission" };
    if (target.kind === "entry") return { kind: "entry", entryId: target.entryId };
    return { kind: "draft", draftId: target.draftId };
  }, [target]);

  // The single completion sink. Fires once per successful upload —
  // both for in-mount uploads (via the awaited `uploadAndAwait`
  // promise) AND for cross-mount rows the queue runner finishes
  // independently (via `useUploadStatusForScope`'s internal listen).
  // The reducer's `attachmentUploaded` upsert is id-deduped so the
  // double-emit is harmless.
  const handleScopedComplete = useCallback(
    (attachment: UploadCompleteResponse) => {
      dispatch({
        type: "attachmentUploaded",
        scope,
        // The store's `AnyAttachment` union narrows by scope; entry-
        // and draft-scope go through `DraftAttachment`, submission-
        // scope through `SubmissionAttachment`. The wire shape from
        // /complete is structurally compatible with both, but TS
        // won't accept the union without a cast on this seam.
        attachment: attachment as unknown as DraftAttachment,
      });
    },
    [dispatch, scope],
  );

  const inFlight = useUploadStatusForScope({
    submissionId: target.submissionId,
    scope: target.kind,
    scopeId:
      target.kind === "entry" ? target.entryId : target.kind === "draft" ? target.draftId : null,
    onComplete: handleScopedComplete,
  });

  const uploadFiles = useCallback<UseAttachmentSlotResult["uploadFiles"]>(
    async (category, files, source, onFileProgress, onFileSettled) => {
      const succeeded: UploadCompleteResponse[] = [];
      const failed: string[] = [];

      // Parallel enqueue — each `uploadAndAwait` writes its IDB row
      // immediately, so the queue surfaces the full batch to in-flight
      // consumers right away instead of one at a time. Single-flight
      // chunking is enforced by the queue runner regardless of how
      // many we kick off here, so the server doesn't see a parallel
      // burst.
      await Promise.all(
        files.map(async (file, i) => {
          const normalized = normalizeFileForUpload(file);
          try {
            const imageMetadata = normalized.type.startsWith("image/")
              ? await collectCaptureMetadata(source, normalized)
              : null;
            const attachment = await uploadAndAwait(
              {
                submissionId: target.submissionId,
                scope: target.kind,
                scopeId:
                  target.kind === "entry"
                    ? target.entryId
                    : target.kind === "draft"
                      ? target.draftId
                      : null,
                category,
                caption: null,
                imageMetadata,
                file: normalized,
              },
              (fraction) => onFileProgress?.(i, fraction),
            );
            // null means "upload completed but the attachment payload
            // didn't make it back to this promise" — typically the
            // SW broadcast arrived after the page-side awaitBroadcast
            // window timed out. Server has the row; the change-stream
            // poll surfaces it. We just don't count it as a `succeeded`
            // entry on this batch since we can't pass the attachment
            // back to the caller here.
            if (attachment) succeeded.push(attachment);
          } catch (err) {
            failed.push((err as Error).message);
          } finally {
            // Fire per-file settle BEFORE the Promise.all resolves
            // so consumers can drop optimistic state (and free blob
            // URLs / decoded bitmaps) as each file finishes —
            // critical on iOS PWA where holding two 12-MP previews
            // until the slowest upload completes can trip the
            // memory-pressure kill.
            onFileSettled?.(i);
          }
        }),
      );

      return { succeeded, failed };
    },
    [target],
  );

  const [deletingIds, setDeletingIds] = useState<Set<number>>(new Set());
  // Sync mirror of `deletingIds` for the duplicate guard — reading
  // React state inside the callback would race a double-tap that
  // lands before the re-render commits the first tap's set.
  const deletingRef = useRef<Set<number>>(new Set());

  const deleteAttachment = useCallback<UseAttachmentSlotResult["deleteAttachment"]>(
    async (attachmentId) => {
      // Duplicate-request guard. The server's delete-claim makes the
      // race harmless (idempotent 204), but the second request is
      // still pointless network + a confusing error surface if it
      // loses differently — drop it at the source.
      if (deletingRef.current.has(attachmentId)) return false;
      deletingRef.current.add(attachmentId);
      setDeletingIds(new Set(deletingRef.current));
      setError(null);
      try {
        const res = await fetch(`/api/attachments/${attachmentId}`, { method: "DELETE" });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { detail?: string } | null;
          throw new Error(body?.detail ?? `Delete failed (${res.status})`);
        }
        dispatch({ type: "attachmentDeleted", scope, attachmentId });
        return true;
      } catch (err) {
        setError((err as Error).message);
        return false;
      } finally {
        deletingRef.current.delete(attachmentId);
        setDeletingIds(new Set(deletingRef.current));
      }
    },
    [dispatch, scope],
  );

  return { inFlight, error, setError, uploadFiles, deleteAttachment, deletingIds };
}
