"use client";

import { useState, useCallback, useRef, useMemo } from "react";
import { AttachmentCategory, CaptureSource, type FileType } from "@/lib/enum-metadata";
import { Trash2, FileText, Camera, ImagePlus, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { ConfirmModal } from "@/components/ui/modal";
import { MediaViewer, type ViewerMedia } from "@/components/ui/media-viewer";
import { AttachmentThumb } from "@/components/ui/attachment-thumb";
import { ensureOrientationPermission, getCurrentPosition } from "@/lib/permissions/permissions";
import { buildPreviewThumbnail } from "@/lib/files/preview-thumbnail";
import { buildAcceptFromFileTypes } from "./entry-attachments";
import { useAttachmentSlot } from "./use-attachment-slot";
import { cancel } from "@/lib/uploads/queue";
import { type ScopedUploadStatus } from "@/lib/uploads/use-upload-status";
import { selectSubmissionAttachments, useSubmissionState } from "@/lib/submissions/editor-store";

// Subset of the Attachment row this view needs. submissionId/entryId/draftId/createdAt
// also live on the row but we don't render them here.
export interface SubmissionAttachment {
  id: number;
  category: AttachmentCategory;
  fileName: string;
  filePath: string;
  fileType: FileType;
  fileSize: number;
  imageMetadata: {
    latitude: number | null;
    longitude: number | null;
    gpsAccuracy: number | null;
    heading: number | null;
    headingAccuracy: number | null;
    pitch: number | null;
    capturedAt: Date | string;
    captureSource: CaptureSource;
  } | null;
}

interface PendingFile {
  key: string;
  name: string;
  size: number;
  type: string;
  previewUrl: string | null;
  category: AttachmentCategory;
  progress: number; // 0-100
}

interface AttachmentsStepProps {
  submissionId: number;
  initialFiles: SubmissionAttachment[];
  /** Allowed file types per category (`["image", "pdf"]` etc.).
   *  Drives the browse input's `accept` so it's derived from the
   *  schema instead of hardcoded. */
  submissionCategoryAllowedFileTypes: Partial<Record<AttachmentCategory, readonly FileType[]>>;
  editable: boolean;
}

const CATEGORIES: ReadonlyArray<{
  key: AttachmentCategory;
  label: string;
  description: string;
  required: boolean;
}> = [
  {
    key: AttachmentCategory.map,
    label: "Map",
    description: "Project map scan or photo — required for submission",
    required: true,
  },
  {
    key: AttachmentCategory.jsa,
    label: "JSA",
    description: "Job Safety Analysis",
    required: false,
  },
  {
    key: AttachmentCategory.document,
    label: "Additional Documents",
    description: "Any other supporting documents",
    required: false,
  },
];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Hook-driven row for an in-flight upload that didn't originate in
 *  this mount (page refreshed mid-upload, second tab, etc). No blob
 *  preview — the IDB row holds the file but we don't pull the Blob
 *  out just for a thumbnail — and a cancel × that calls
 *  `queue.cancel(localId)`. Same footprint as PendingFileRow so the
 *  list doesn't reflow when one path replaces the other. */
function InFlightFileRow({
  item,
  editable,
  onCancel,
}: {
  item: ScopedUploadStatus;
  editable: boolean;
  onCancel: () => void;
}) {
  const pct = Math.round(item.progress * 100);
  // pending_auth renders with the failed (amber) treatment — the
  // operator needs to act (sign in) — but the label says the upload
  // resumes rather than reading as lost work.
  const failed = item.status === "failed" || item.status === "pending_auth";
  const finalizing = item.status === "completing";
  const statusLabel =
    item.status === "failed"
      ? "Failed"
      : item.status === "pending_auth"
        ? "Sign in to resume"
        : finalizing
          ? "Finalizing…"
          : `${pct}%`;
  return (
    <div className="px-3 py-2 space-y-1.5">
      <div className="flex items-center gap-2.5">
        <div
          className={cn(
            "w-8 h-8 rounded flex items-center justify-center shrink-0",
            failed ? "bg-amber-100 text-amber-700" : "bg-gray-200 text-gray-400",
          )}
        >
          <FileText className="h-4 w-4" />
        </div>
        <span className="flex-1 min-w-0 text-xs text-gray-500 truncate" title={item.fileName}>
          {item.fileName}
        </span>
        <span
          className={cn(
            "text-[11px] tabular-nums shrink-0",
            failed ? "text-amber-700" : "text-gray-400",
          )}
        >
          {statusLabel}
        </span>
        {editable && (
          <button
            type="button"
            onClick={onCancel}
            className="shrink-0 rounded p-1 text-gray-400 hover:text-red-600 hover:bg-red-50"
            title="Cancel upload"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <div className="w-full h-1 bg-gray-200 rounded-full overflow-hidden">
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-200",
            failed ? "bg-amber-500" : "bg-blue-600",
          )}
          style={{ width: `${failed ? 100 : pct}%` }}
        />
      </div>
    </div>
  );
}

/** Optimistic preview row with progress bar */
function PendingFileRow({ file }: { file: PendingFile }) {
  return (
    <div className="px-3 py-2 space-y-1.5">
      <div className="flex items-center gap-2.5">
        {file.previewUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element -- blob URL preview */
          <img
            src={file.previewUrl}
            alt={file.name}
            className="w-8 h-8 rounded object-cover shrink-0 opacity-60"
          />
        ) : (
          <div className="w-8 h-8 rounded bg-gray-200 flex items-center justify-center shrink-0">
            <FileText className="h-4 w-4 text-gray-400" />
          </div>
        )}
        <span className="flex-1 min-w-0 text-xs text-gray-500 truncate">{file.name}</span>
        <span className="text-[11px] text-gray-400 tabular-nums shrink-0">{file.progress}%</span>
      </div>
      <div className="w-full h-1 bg-gray-200 rounded-full overflow-hidden">
        <div
          className="h-full bg-blue-600 rounded-full transition-[width] duration-200"
          style={{ width: `${file.progress}%` }}
        />
      </div>
    </div>
  );
}

/** Camera / Browse split button — matches entry-photos pattern */
function UploadButtons({
  category,
  allowedFileTypes,
  onFiles,
  disabled,
}: {
  category: AttachmentCategory;
  allowedFileTypes: readonly FileType[];
  onFiles: (files: File[], source: CaptureSource) => void;
  disabled: boolean;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const pendingSourceRef = useRef<CaptureSource | null>(null);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const source = pendingSourceRef.current ?? CaptureSource.library;
      onFiles(Array.from(e.target.files), source);
      e.target.value = "";
    }
    pendingSourceRef.current = null;
  };

  // Browse-input accept derived from the category's allowed types.
  // Camera input always stays `image/*` — you can't photograph a PDF.
  const browseAccept = buildAcceptFromFileTypes(allowedFileTypes);

  return (
    <>
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleChange}
        className="hidden"
        id={`camera-${category}`}
      />
      <input
        ref={fileRef}
        type="file"
        accept={browseAccept}
        multiple
        onChange={handleChange}
        className="hidden"
        id={`browse-${category}`}
      />
      <div className="flex shrink-0 rounded-md border border-gray-300 overflow-hidden shadow-sm">
        <button
          type="button"
          onClick={() => {
            // Fire geolocation FIRST and synchronously — Chrome
            // tracks the user-gesture context across the call, but
            // only if `navigator.geolocation.getCurrentPosition` is
            // invoked before any await. Our wrapper's Promise
            // executor calls it synchronously, so this counts.
            void getCurrentPosition();
            void (async () => {
              // AWAIT orientation permission on the same user gesture
              // before triggering the file input — iOS drops the
              // input.click() when a native permission alert is still
              // pending (same pattern as entry-photos's outer pill).
              await ensureOrientationPermission();
              pendingSourceRef.current = CaptureSource.camera;
              cameraRef.current?.click();
            })();
          }}
          disabled={disabled}
          className="flex items-center gap-1 px-3.5 py-2.5 text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 active:bg-gray-100 transition-colors disabled:opacity-50"
          title="Take photo"
        >
          <Camera className="w-4.5 h-4.5" />
        </button>
        <div className="w-px bg-gray-300" />
        <button
          type="button"
          onClick={() => {
            pendingSourceRef.current = CaptureSource.library;
            fileRef.current?.click();
          }}
          disabled={disabled}
          className="flex items-center gap-1 px-3.5 py-2.5 text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 active:bg-gray-100 transition-colors disabled:opacity-50"
          title="Browse files"
        >
          <ImagePlus className="w-4.5 h-4.5" />
        </button>
      </div>
    </>
  );
}

export function AttachmentsStep({
  submissionId,
  initialFiles,
  submissionCategoryAllowedFileTypes,
  editable,
}: AttachmentsStepProps) {
  const [pending, setPending] = useState<PendingFile[]>([]);
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  // Files: read from the editor store as the single source of truth.
  // The selector returns a stable array reference when the
  // submission's attachments don't change, so Zustand only re-renders
  // us on real updates.
  //
  // `initialFiles` is only the SSR bootstrap — the store was seeded
  // from it in `submission-editor.tsx`, so reading from the store is
  // equivalent at mount and live thereafter.
  void initialFiles; // intentionally unread post-bootstrap — kept on the prop for SSR seeding only
  const files = useSubmissionState(selectSubmissionAttachments);

  // Hook owns: queue interaction, store dispatch on completion,
  // in-flight surfacing, delete round-trip. Same hook shape powers
  // `entry-attachments.tsx`. The hook's `error` is the single source
  // for upload + delete failures here; we still keep a setter
  // wrapper alias so existing call sites read naturally.
  const slot = useAttachmentSlot({ kind: "submission", submissionId });
  const setError = slot.setError;
  const error = slot.error;
  const inFlightUploads = slot.inFlight;

  // Flat, order-stable media list across all categories — what the
  // MediaViewer cycles through. Built in the same order the UI renders
  // (CATEGORIES declaration × category sort order) so clicking "the 2nd
  // file I see" lands on the 2nd entry in the viewer. Includes PDFs;
  // unknown file types are omitted and keep their open-in-new-tab
  // behavior.
  const { viewerMedia, indexByFileId } = useMemo(() => {
    const media: ViewerMedia[] = [];
    const indexById = new Map<number, number>();
    for (const cat of CATEGORIES) {
      const catFiles = files.filter((f) => f.category === cat.key);
      for (const f of catFiles) {
        if (f.fileType === "image") {
          // Images use the optimized JPEG variant (3072px, 90%).
          indexById.set(f.id, media.length);
          const im = f.imageMetadata;
          media.push({
            kind: "image",
            src: `/api/attachments/${f.id}?variant=opt`,
            alt: f.fileName,
            caption: f.fileName,
            category: cat.label,
            metadata: im
              ? {
                  latitude: im.latitude,
                  longitude: im.longitude,
                  gpsAccuracy: im.gpsAccuracy,
                  heading: im.heading,
                  headingAccuracy: im.headingAccuracy,
                  pitch: im.pitch,
                  capturedAt: im.capturedAt,
                  captureSource: im.captureSource,
                }
              : null,
          });
        } else if (f.fileType === "pdf") {
          // PDFs have no derived variant — serve the original.
          indexById.set(f.id, media.length);
          media.push({
            kind: "pdf",
            src: `/api/attachments/${f.id}`,
            caption: f.fileName,
            category: cat.label,
          });
        }
      }
    }
    return { viewerMedia: media, indexByFileId: indexById };
  }, [files]);

  const openViewerForFile = useCallback(
    (file: SubmissionAttachment) => {
      const idx = indexByFileId.get(file.id);
      if (idx != null) setViewerIndex(idx);
    },
    [indexByFileId],
  );

  const uploadFiles = useCallback(
    async (category: AttachmentCategory, selectedFiles: File[], source: CaptureSource) => {
      if (selectedFiles.length === 0) return;
      setError(null);

      // Optimistic previews — one per selected file. The hook drives
      // the actual upload + dispatch; this local `pending` state
      // exists only for the thumbnail strip so the operator sees
      // what they just added immediately.
      //
      // previewUrl is a downsampled-at-decode JPEG data URL (~10 KB)
      // built via `buildPreviewThumbnail`, NOT a blob URL backed by
      // the original File. The blob-URL approach was the previous
      // shape and forced the browser to decode the full-resolution
      // image — a 12-MP photo allocates ~50 MB of decoded bitmap.
      // Holding several of those across a multi-file pending list
      // tripped the iOS PWA OS-kill memory threshold, even with
      // per-file revocation on success: queued uploads still kept
      // their previews alive until their own turn finished.
      // Decoding small at the source means total preview memory is
      // single-digit-KB regardless of batch size.
      const optimistic: PendingFile[] = selectedFiles.map((f, i) => ({
        key: `${Date.now()}-${i}`,
        name: f.name,
        size: f.size,
        type: f.type,
        previewUrl: null,
        category,
        progress: 0,
      }));
      setPending((prev) => [...prev, ...optimistic]);

      // Fill in thumbnails async per-file so the row appears
      // instantly (with a placeholder icon) and the small thumbnail
      // streams in. Failures (HEIC on Chrome, decode errors) leave
      // previewUrl null and the placeholder icon stays.
      void Promise.all(
        selectedFiles.map(async (f, i) => {
          if (!f.type.startsWith("image/")) return;
          const thumb = await buildPreviewThumbnail(f).catch(() => null);
          if (!thumb) return;
          const key = optimistic[i].key;
          setPending((prev) => prev.map((p) => (p.key === key ? { ...p, previewUrl: thumb } : p)));
        }),
      );

      const clearPending = (i: number) => {
        const opt = optimistic[i];
        setPending((prev) => prev.filter((p) => p.key !== opt.key));
      };

      // Hook handles the parallel enqueue, IDB row writes, /init →
      // chunk PUTs → /complete dance, and dispatching
      // `attachmentUploaded` for each completion. We thread per-file
      // progress into the optimistic `pending` rows AND drop each
      // pending row (revoking its blob URL) the instant that file's
      // upload settles. Per-file clear matters for memory: a 12-MP
      // photo's blob-URL preview holds a ~50 MB decoded bitmap, and
      // letting two of those linger until the slowest upload
      // finishes plus the success-path re-render is enough to trip
      // the iOS PWA memory-pressure killer. Batch-end clear was the
      // bug; per-file is the fix.
      const { failed } = await slot.uploadFiles(
        category,
        selectedFiles,
        source,
        (fileIndex, fraction) => {
          const opt = optimistic[fileIndex];
          const pct = Math.round(fraction * 100);
          setPending((prev) => prev.map((p) => (p.key === opt.key ? { ...p, progress: pct } : p)));
        },
        (fileIndex) => {
          clearPending(fileIndex);
        },
      );

      if (failed.length > 0) setError(failed.join("; "));
    },
    [slot, setError],
  );

  const deleteFile = useCallback(
    async (fileId: number) => {
      // slot.deleteAttachment dispatches `attachmentDeleted` to the
      // store, which is the single source the list renders from.
      await slot.deleteAttachment(fileId);
    },
    [slot],
  );

  return (
    <div className="space-y-3">
      {error && <div className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}

      {CATEGORIES.map((cat) => {
        const catFiles = files.filter((f) => f.category === cat.key);
        const catPending = pending.filter((p) => p.category === cat.key);
        // Hook items keyed by category, then deduped against the
        // local `pending` set by file name. The dedupe is heuristic —
        // an operator who picks two files with the same name in one
        // batch (rare) gets one rendered as PendingFileRow and one as
        // InFlightFileRow until the first finishes. Acceptable for
        // the visibility win after refresh.
        const pendingNames = new Set(catPending.map((p) => p.name));
        const catInFlight = inFlightUploads.filter(
          (i) => i.category === cat.key && !pendingNames.has(i.fileName),
        );
        // `catInFlight` keeps `failed` rows so they still render below (with
        // their cancel affordance). But a failed row is NOT "uploading" —
        // counting it would pin the spinner and keep this category's upload
        // buttons `disabled`, locking the operator out of retrying. Gate the
        // busy state on genuinely-active statuses only, mirroring the per-entry
        // modal (entry-attachments.tsx).
        const catActiveInFlight = catInFlight.filter(
          (i) => i.status !== "failed" && i.status !== "pending_auth",
        );
        const isUploading = catPending.length > 0 || catActiveInFlight.length > 0;
        const unsatisfiedRequired = cat.required && catFiles.length === 0;
        const satisfiedRequired = cat.required && catFiles.length > 0;

        return (
          <div
            key={cat.key}
            className={cn(
              "rounded-md border p-3 space-y-2",
              unsatisfiedRequired
                ? "border-red-300 bg-red-50/40"
                : satisfiedRequired
                  ? "border-green-300 bg-green-50/40"
                  : "border-gray-200 bg-gray-50/40",
            )}
          >
            {/* Header */}
            <div className="flex items-start gap-2">
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={cn(
                      "text-sm font-medium",
                      unsatisfiedRequired
                        ? "text-red-900"
                        : satisfiedRequired
                          ? "text-green-900"
                          : "text-gray-900",
                    )}
                  >
                    {cat.label}
                  </span>
                  {cat.required && (
                    <span
                      className={cn(
                        "text-[10px] font-semibold uppercase tracking-wide",
                        unsatisfiedRequired ? "text-red-700" : "text-green-700",
                      )}
                    >
                      Required
                    </span>
                  )}
                  {catFiles.length > 0 && (
                    <span className="text-[11px] text-gray-500">
                      {catFiles.length} {catFiles.length === 1 ? "file" : "files"}
                    </span>
                  )}
                  {isUploading && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-blue-600">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Uploading
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-gray-500 leading-tight mt-0.5">{cat.description}</p>
              </div>

              {/* Upload buttons */}
              {editable && (
                <UploadButtons
                  category={cat.key}
                  allowedFileTypes={submissionCategoryAllowedFileTypes[cat.key] ?? []}
                  onFiles={(selected, source) => void uploadFiles(cat.key, selected, source)}
                  disabled={isUploading}
                />
              )}
            </div>

            {/* File list + pending */}
            {(catFiles.length > 0 || catPending.length > 0 || catInFlight.length > 0) && (
              <div className="space-y-1">
                {catFiles.map((file) => {
                  // Known media types (image, pdf) open in MediaViewer
                  // with a category chip (Map / JSA / Additional
                  // Documents). Image attachments have an ImageMetadata
                  // sidecar with capture fields; PDFs have PdfMetadata
                  // (pageCount / title / author). Unknown file types
                  // fall back to open-in-new-tab.
                  const isViewable = file.fileType === "image" || file.fileType === "pdf";
                  // DELETE in flight — dim the row, swap the trash
                  // for a spinner, refuse re-taps. Without the cue,
                  // the row sat unchanged through the request and
                  // operators re-confirmed (duplicate DELETEs).
                  const deleting = slot.deletingIds.has(file.id);
                  return (
                    <div
                      key={file.id}
                      className={cn(
                        "flex items-center gap-2.5 group",
                        deleting && "opacity-40 pointer-events-none",
                      )}
                    >
                      {isViewable ? (
                        <button
                          type="button"
                          onClick={() => openViewerForFile(file)}
                          className="shrink-0"
                          title="Open file"
                        >
                          <AttachmentThumb attachment={file} size={32} />
                        </button>
                      ) : (
                        <a
                          href={`/api/attachments/${file.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0"
                          title="Open file"
                        >
                          <AttachmentThumb attachment={file} size={32} />
                        </a>
                      )}
                      {isViewable ? (
                        <button
                          type="button"
                          onClick={() => openViewerForFile(file)}
                          className="flex-1 min-w-0 text-xs text-gray-700 truncate hover:underline text-left"
                        >
                          {file.fileName}
                          <span className="text-gray-400 ml-1.5">
                            {formatFileSize(file.fileSize)}
                          </span>
                        </button>
                      ) : (
                        <a
                          href={`/api/attachments/${file.id}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 min-w-0 text-xs text-gray-700 truncate hover:underline"
                        >
                          {file.fileName}
                          <span className="text-gray-400 ml-1.5">
                            {formatFileSize(file.fileSize)}
                          </span>
                        </a>
                      )}
                      {editable && (
                        <button
                          type="button"
                          disabled={deleting}
                          onClick={() => setPendingDeleteId(file.id)}
                          className={cn(
                            "p-1 shrink-0 transition-opacity",
                            deleting
                              ? "text-gray-400"
                              : "text-gray-400 hover:text-red-600 sm:opacity-0 sm:group-hover:opacity-100",
                          )}
                          title={deleting ? "Deleting…" : "Delete file"}
                        >
                          {deleting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}
                {catPending.map((pf) => (
                  <PendingFileRow key={pf.key} file={pf} />
                ))}
                {catInFlight.map((item) => (
                  <InFlightFileRow
                    key={item.localId}
                    item={item}
                    editable={editable}
                    onCancel={() => void cancel(item.localId)}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}

      <ConfirmModal
        open={pendingDeleteId !== null}
        onClose={() => setPendingDeleteId(null)}
        onConfirm={() => {
          const id = pendingDeleteId!;
          setPendingDeleteId(null);
          void deleteFile(id);
        }}
        title="Delete this file?"
        message="This action cannot be undone."
        confirmLabel="Delete"
        variant="danger"
      />

      {viewerIndex !== null && (
        <MediaViewer
          media={viewerMedia}
          index={viewerIndex}
          onClose={() => setViewerIndex(null)}
          onIndexChange={setViewerIndex}
        />
      )}
    </div>
  );
}

export function hasRequiredMap(files: SubmissionAttachment[]): boolean {
  return files.some((f) => f.category === AttachmentCategory.map);
}
