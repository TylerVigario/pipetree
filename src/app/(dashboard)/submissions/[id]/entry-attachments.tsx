"use client";

import {
  AttachmentCategory,
  AttachmentCategoryMeta,
  CaptureSource,
  type FileType,
} from "@/lib/enum-metadata";

/**
 * Inline attachment affordance for an entry or in-progress draft.
 *
 * Design philosophy (iterated with the operator):
 *
 *   * The entry row shows exactly one button, regardless of entry
 *     type. Never more. Muscle memory should be the same whether
 *     you're on a mainline inspection or a cleanout request.
 *
 *   * The button's COLOR communicates required-attachment state at a
 *     glance:
 *       red    — at least one required category is unsatisfied
 *       green  — all required categories are satisfied
 *       gray   — no required categories apply to this entry
 *
 *   * Tapping the button ALWAYS opens a modal that lists every category
 *     (required + recommended + an Other fallback). Each category row in
 *     the modal shows its own satisfaction state, attachment count,
 *     existing thumbnails, and a "Take photo / Choose file" pair.
 *     Tapping a specific category's button opens the camera (image
 *     only) or file picker (image + PDF / whatever the category's
 *     `allowedFileTypes` permits) scoped to that category.
 *
 *   * Attachments can be deleted directly from the modal — each
 *     thumbnail has an × button.
 *
 * Uploads happen against the entry's real id, so this only works post-
 * save for entry scope. Drafts route uploads against `draftId` and
 * surface them via the editor store.
 *
 * Queue interaction, store dispatch, in-flight surfacing, and the
 * delete round-trip all live in `useAttachmentSlot` — see that file
 * for why the consolidation. This file owns the modal shell + the
 * compact category-card UI + the MediaViewer integration.
 */

import { useMemo, useRef, useState } from "react";
import {
  Camera,
  X,
  CheckCircle2,
  Loader2,
  ImagePlus,
  PaintBucket,
  MapPin,
  ArrowDown,
  ArrowUp,
  CircleDot,
  ClipboardList,
  Wrench,
  Car,
  Images,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/modal";
import { MediaViewer, type ViewerMedia } from "@/components/ui/media-viewer";
import { AttachmentThumb } from "@/components/ui/attachment-thumb";
import { ensureOrientationPermission, getCurrentPosition } from "@/lib/permissions/permissions";
import { cancel } from "@/lib/uploads/queue";
import type { ScopedUploadStatus } from "@/lib/uploads/use-upload-status";
import { selectDraftAttachments, useSubmissionState } from "@/lib/submissions/editor-store";
import { debugLog } from "@/lib/debug-log";
import { useAttachmentSlot, type AttachmentTarget } from "./use-attachment-slot";

// --- Shared types mirroring the DB schema ---

export interface EntryCategoryRequirement {
  category: AttachmentCategory;
  required: boolean;
  minCount: number;
  sortOrder: number;
  /** Allowed file-type values from `AttachmentCategoryAllowedFileTypes`
   *  — drives the browse input's `accept` string. Camera input stays
   *  `image/*` regardless. Optional because record-side uses don't
   *  need it; only the picker reads it. */
  allowedFileTypes?: readonly FileType[];
}

/** Map a category's allowed FileType values to a comma-separated MIME
 *  string suitable for `<input type="file" accept="...">`. Image kind
 *  uses the `image/*` wildcard; PDF kind explicitly lists both the
 *  MIME type and the extension because some Android browsers don't
 *  match by MIME alone for PDFs. Video lists the wildcard. Returns
 *  `image/*` as a safe default if the category has no types (defensive
 *  — shouldn't happen with the current seed). */
export function buildAcceptFromFileTypes(types: readonly FileType[]): string {
  if (types.length === 0) return "image/*";
  const parts: string[] = [];
  if (types.includes("image")) parts.push("image/*");
  if (types.includes("pdf")) parts.push("application/pdf", ".pdf");
  if (types.includes("video")) parts.push("video/*");
  return parts.join(",") || "image/*";
}

/** UI subset of the Prisma `Attachment` row + `ImageMetadata` sidecar
 *  relation that `baseEntryInclude` returns. `DraftAttachment` (store)
 *  and `UploadCompleteResponse` (wire) both carry MORE — FK context
 *  (`submissionId`/`entryId`/`draftId`), `pdfMetadata`,
 *  `imageMetadata.orientation` — none of which the operator-side UI
 *  reads, so they're left off here. Those wider shapes are structurally
 *  assignable to this one. No flatteners; pass attachments through
 *  directly. `capturedAt` and `createdAt` accept `Date | string`
 *  because Next.js serializes Date over the server→client boundary
 *  but the in-memory store shape keeps Date — viewer + chips already
 *  accept both. */
export interface EntryAttachment {
  id: number;
  category: AttachmentCategory;
  filePath: string;
  fileName: string;
  fileSize: number;
  caption: string | null;
  createdAt: Date | string;
  fileType: FileType;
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

// ============================================================================
// EntryAttachments — single button + modal category picker
// ============================================================================

/** Target descriptor — exactly one of these is supplied by the caller.
 *  Submission-scope uploads go through `attachments-step.tsx` instead;
 *  this component is purpose-built for the entry/draft modal flow. */
export type EntryAttachmentTarget = Exclude<AttachmentTarget, { kind: "submission" }>;

interface EntryAttachmentsProps {
  target: EntryAttachmentTarget;
  /** All entry categories applicable to this entry type, including the
   *  seeded "other_entry" sentinel for free-form uploads. */
  requirements: EntryCategoryRequirement[];
  photos: EntryAttachment[];
  editable?: boolean;
}

export function EntryAttachments({
  target,
  requirements,
  photos: initialPhotos,
  editable = true,
}: EntryAttachmentsProps) {
  const [modalOpen, setModalOpen] = useState(false);
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const pendingCategoryRef = useRef<AttachmentCategory | null>(null);
  // `uploading` is a local "this mount kicked off a batch" flag — busy
  // from the moment files are picked, through client-side normalization /
  // metadata collection, which happens BEFORE the queue has a row to
  // surface. It's only a busy cue; it carries no progress. All progress
  // comes from the queue (`slot.inFlight`, below) so there's one source of
  // truth — the same one the global "N uploading…" indicator reads. A
  // parallel local progress number is what kept drifting (it was preferred
  // over the queue yet never wired to the progress callback → stuck at 0%).
  const [uploading, setUploading] = useState(false);
  const [uploadFileName, setUploadFileName] = useState<string | null>(null);

  // Browse-input accept = union of every category's allowed types.
  // The server gates per-category at /init via `allowedFileTypes`,
  // so the union UX is "show me everything any category supports;
  // I'll get a clear error if I drop the wrong type into the wrong
  // slot." Camera input stays `image/*` regardless — you can't
  // photograph a PDF.
  const browseAccept = useMemo(() => {
    const types = new Set<FileType>();
    for (const r of requirements) {
      for (const c of r.allowedFileTypes ?? []) types.add(c);
    }
    return buildAcceptFromFileTypes([...types]);
  }, [requirements]);

  // Hook owns: queue interaction, store dispatch on completion,
  // in-flight surfacing, delete round-trip. Same hook shape powers
  // `attachments-step.tsx` for submission-scope.
  const slot = useAttachmentSlot(target);

  // Source-of-truth resolves by scope; both ultimately read from the
  // editor store, just via different access paths:
  //   - draft: read directly via `selectDraftAttachments` (this
  //     component isn't rendered per store-entry, so it needs the
  //     selector). Returns a stable array reference when the draft's
  //     attachments don't change, so Zustand only re-renders us on
  //     real updates.
  //   - entry: arrives live via the `initialPhotos` prop, which
  //     entry-row derives from its store-sourced entry
  //     (`entry.entry.attachments`); the optimistic `attachmentUploaded`
  //     / `attachmentDeleted` dispatches keep that current.
  const draftAttachments = useSubmissionState((s) =>
    target.kind === "draft" ? selectDraftAttachments(s, target.draftId) : null,
  );
  const photos: EntryAttachment[] =
    target.kind === "draft" && draftAttachments ? draftAttachments : initialPhotos;

  // Group attachments by category for per-category counts and
  // thumbnail rendering. Server-side `orderBy: [category, createdAt]`
  // already returns them in render order, so no client-side sort here.
  const byCategory = new Map<AttachmentCategory, EntryAttachment[]>();
  for (const p of photos) {
    if (!byCategory.has(p.category)) byCategory.set(p.category, []);
    byCategory.get(p.category)!.push(p);
  }

  // Same shape, for in-flight uploads.
  const inFlightByCategory = new Map<AttachmentCategory, ScopedUploadStatus[]>();
  for (const item of slot.inFlight) {
    if (!inFlightByCategory.has(item.category)) inFlightByCategory.set(item.category, []);
    inFlightByCategory.get(item.category)!.push(item);
  }

  // Effective upload state for the collapsed-row button + modal banner.
  // Busy = the local kickoff flag OR the queue having active rows, so the
  // spinner shows immediately (before the queue surfaces a row) AND for
  // uploads resumed after reload / started from another tab. Progress is
  // ALWAYS the queue's per-file fractions — one source of truth, the same
  // `chunksUploaded/totalChunks` the global "N uploading…" indicator uses,
  // so the two can never disagree.
  //
  // Only ACTIVE statuses count. `slot.inFlight` retains `failed` rows
  // (the queue keeps them for visibility / retry); treating those as
  // "uploading" would pin the button to a stuck spinner at a stale
  // fraction and hide the count / required pills with nothing actually
  // running. pending / uploading / completing are the genuinely-busy
  // states.
  // pending_auth is likewise not busy — a parked row pinning the
  // spinner would lock the modal for the whole signed-out stretch.
  const activeUploads = slot.inFlight.filter(
    (i) => i.status !== "failed" && i.status !== "pending_auth",
  );
  const queueUploading = activeUploads.length > 0;
  const effectiveUploading = uploading || queueUploading;
  const effectiveProgress = Math.round(
    (activeUploads.reduce((sum, i) => sum + i.progress, 0) / (activeUploads.length || 1)) * 100,
  );

  const sortedRequirements = [...requirements].sort((a, b) => a.sortOrder - b.sortOrder);

  // Button color — reflects aggregate required-category satisfaction.
  // Any unsatisfied required → red. All required satisfied → green.
  // No required categories at all → neutral gray.
  const requiredCategories = sortedRequirements.filter((r) => r.required);
  const unsatisfiedRequired = requiredCategories.filter(
    (r) => (byCategory.get(r.category)?.length ?? 0) < r.minCount,
  );
  const buttonState: "red" | "green" | "neutral" =
    requiredCategories.length === 0 ? "neutral" : unsatisfiedRequired.length > 0 ? "red" : "green";

  // Build the flat MediaViewer list once. Images use the optimized
  // JPEG variant; PDFs serve the original. Unknown kinds (e.g. future
  // video/audio before viewer support lands) are omitted — clicking
  // their thumb is a no-op until a kind branch is added here. Index
  // map lets the click handler resolve a photo's spot in the viewer
  // list (which may differ from its position in `photos` if some
  // entries are unviewable).
  const { viewerMedia, indexByPhotoId } = useMemo(() => {
    const media: ViewerMedia[] = [];
    const indexById = new Map<number, number>();
    for (const p of photos) {
      const label = AttachmentCategoryMeta[p.category].label;
      if (p.fileType === "image") {
        indexById.set(p.id, media.length);
        const im = p.imageMetadata;
        media.push({
          kind: "image",
          src: `/api/attachments/${p.id}?variant=opt`,
          alt: p.caption ?? "Entry attachment",
          caption: p.caption,
          category: label,
          metadata: im && {
            latitude: im.latitude,
            longitude: im.longitude,
            gpsAccuracy: im.gpsAccuracy,
            heading: im.heading,
            headingAccuracy: im.headingAccuracy,
            pitch: im.pitch,
            capturedAt: im.capturedAt,
            captureSource: im.captureSource,
          },
        });
      } else if (p.fileType === "pdf") {
        indexById.set(p.id, media.length);
        media.push({
          kind: "pdf",
          src: `/api/attachments/${p.id}`,
          caption: p.caption ?? p.fileName,
          category: label,
        });
      }
    }
    return { viewerMedia: media, indexByPhotoId: indexById };
  }, [photos]);

  const openViewer = (photoId: number) => {
    const idx = indexByPhotoId.get(photoId);
    if (idx != null) setViewerIndex(idx);
  };

  // Read-only + empty: nothing to show. Placed after all hooks so the
  // hook order stays stable across renders.
  if (photos.length === 0 && !editable) return null;

  const openCamera = (category: AttachmentCategory) => {
    pendingCategoryRef.current = category;
    debugLog("camera", "openCamera category=", category, "refPopulated=", !!cameraInputRef.current);
    // No permission prompt here — the outer pill's click handler
    // already fired ensureCapturePermissions(). Running the
    // orientation prompt from THIS gesture would cause iOS to drop
    // the follow-up input.click() (native alert in front of the
    // page consumes the click), which was the original bug.
    cameraInputRef.current?.click();
    debugLog("camera", "input.click() returned");
  };

  const openBrowser = (category: AttachmentCategory) => {
    pendingCategoryRef.current = category;
    debugLog("browser", "openBrowser category=", category, "refPopulated=", !!fileInputRef.current);
    fileInputRef.current?.click();
    debugLog("browser", "input.click() returned");
  };

  const onFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    debugLog("upload", "onFilePicked fired files=", picked.length);
    if (picked.length === 0) return;
    const category = pendingCategoryRef.current;
    // The two inputs share this handler; the source determines
    // captureSource (chain-of-custody marker). Camera input is
    // single-shot per the file-input spec; library is multi-select.
    const captureSource =
      e.target === cameraInputRef.current ? CaptureSource.camera : CaptureSource.library;
    debugLog("upload", "captureSource=", captureSource, "category=", category);

    slot.setError(null);
    setUploading(true);
    setUploadFileName(picked.length === 1 ? picked[0].name : `${picked.length} files`);

    // No onFileProgress callback: progress is read from the queue
    // (`slot.inFlight`) via `effectiveProgress`, not tracked locally.
    const { succeeded, failed } = await slot.uploadFiles(category!, picked, captureSource);

    if (failed.length > 0) {
      slot.setError(
        succeeded.length === 0
          ? failed.join("; ")
          : `${succeeded.length} uploaded, ${failed.length} failed: ${failed.join("; ")}`,
      );
    }

    setUploading(false);
    setUploadFileName(null);
    pendingCategoryRef.current = null;
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (cameraInputRef.current) cameraInputRef.current.value = "";
  };

  // Button styling — matches the form's Save/Discard buttons for
  // visual weight parity. Neutral state is a bare camera icon so
  // entries without required attachments barely register. Red/green
  // states use the same rounded-md + px-3 py-2 pattern as the action
  // buttons but with a lighter color fill so the Save button stays
  // the primary action in the row.
  const requiredTotal = requiredCategories.length;
  const requiredMissing = unsatisfiedRequired.length;
  const redPill = buttonState === "red";
  const greenPill = buttonState === "green";

  return (
    <>
      {editable ? (
        <button
          type="button"
          onClick={() => {
            // Fire geolocation FIRST and synchronously. Chrome only
            // grants the gesture-derived geolocation permission if
            // `navigator.geolocation.getCurrentPosition` is invoked
            // before any await; our wrapper's Promise executor calls
            // it synchronously, so a top-of-handler `void` qualifies.
            // Reachable cache hits / pending coalesces / denied-state
            // short-circuit before that call and don't trip the rule.
            void getCurrentPosition();
            void (async () => {
              // AWAIT the orientation prompt before opening the modal.
              // Fire-and-forgetting it (previous behavior) let iOS's
              // still-pending native permission alert race the user's
              // first per-category camera tap — iOS drops the input.click()
              // when an alert sits on top, the file input's change event
              // fires with empty files, and onFilePicked early-returns
              // without touching upload state (the "first photo just
              // returns and never uploads" symptom). Second attempt
              // works because the prompt is cached by then.
              await ensureOrientationPermission();
              setModalOpen(true);
            })();
          }}
          disabled={uploading}
          className={cn(
            "inline-flex items-center gap-1.5 text-sm font-medium transition-colors disabled:opacity-50 shrink-0",
            redPill
              ? "rounded-md border border-red-300 bg-red-50 text-red-700 px-3 py-2 hover:bg-red-100"
              : greenPill
                ? "rounded-md border border-green-300 bg-green-50 text-green-700 px-3 py-2 hover:bg-green-100"
                : "rounded-md border border-gray-300 bg-white text-gray-500 px-3 py-2 hover:bg-gray-50",
          )}
          title={
            redPill
              ? `${requiredMissing} of ${requiredTotal} required attachment${requiredTotal === 1 ? "" : "s"} missing`
              : greenPill
                ? "All required attachments captured"
                : "Add an attachment"
          }
        >
          <span className="relative">
            {effectiveUploading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Camera className="h-4 w-4" />
            )}
            {photos.length > 0 && !effectiveUploading && (
              <span className="absolute -top-1.5 -right-2 min-w-3.5 h-3.5 rounded-full bg-gray-500 text-white text-[9px] font-bold flex items-center justify-center px-0.5 leading-none">
                {photos.length}
              </span>
            )}
          </span>
          {effectiveUploading && <span className="text-xs tabular-nums">{effectiveProgress}%</span>}
          {redPill && !effectiveUploading && (
            <span className="text-xs tabular-nums">{requiredMissing} required</span>
          )}
          {greenPill && !effectiveUploading && <CheckCircle2 className="h-3.5 w-3.5" />}
        </button>
      ) : (
        photos.length > 0 && (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="p-1.5 text-gray-500 hover:text-[#1e3a5f] hover:bg-gray-50 rounded"
            title={`${photos.length} attachment${photos.length === 1 ? "" : "s"}`}
          >
            <span className="relative">
              <Camera className="h-4 w-4" />
              <span className="absolute -top-1.5 -right-2 min-w-3.5 h-3.5 rounded-full bg-gray-500 text-white text-[9px] font-bold flex items-center justify-center px-0.5 leading-none">
                {photos.length}
              </span>
            </span>
          </button>
        )
      )}

      {/* Hidden file inputs — camera goes directly to the device camera,
          browse opens the gallery/file picker. Both share onFilePicked. */}
      {editable && (
        <>
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => void onFilePicked(e)}
            className="hidden"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept={browseAccept}
            multiple
            onChange={(e) => void onFilePicked(e)}
            className="hidden"
          />
        </>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} className="max-w-md">
        <ModalHeader>Attachments</ModalHeader>
        <ModalBody className="space-y-3">
          {effectiveUploading && (
            <div className="rounded-md bg-blue-50 px-3 py-2 space-y-1.5">
              <div className="flex items-center gap-2 text-xs text-blue-700">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span className="truncate">{uploadFileName ?? "Uploading…"}</span>
                <span className="ml-auto tabular-nums font-medium shrink-0">
                  {effectiveProgress}%
                </span>
              </div>
              <div className="w-full h-1 bg-blue-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-600 rounded-full transition-[width] duration-200"
                  style={{ width: `${effectiveProgress}%` }}
                />
              </div>
            </div>
          )}
          {slot.error && (
            <div className="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{slot.error}</div>
          )}

          {sortedRequirements.length === 0 && (
            <p className="text-xs text-gray-500">
              No attachment categories defined for this entry type.
            </p>
          )}

          {sortedRequirements.map((req) => (
            <CategoryRow
              key={req.category}
              category={req.category}
              requirement={req}
              photos={byCategory.get(req.category) ?? []}
              inFlight={inFlightByCategory.get(req.category) ?? []}
              editable={editable}
              uploading={uploading}
              deletingIds={slot.deletingIds}
              onCamera={() => openCamera(req.category)}
              onBrowse={() => openBrowser(req.category)}
              onDelete={(id) => void slot.deleteAttachment(id)}
              onCancelInFlight={(localId) => void cancel(localId)}
              onViewPhoto={openViewer}
            />
          ))}
        </ModalBody>
      </Modal>

      {viewerIndex !== null && (
        <MediaViewer
          media={viewerMedia}
          index={viewerIndex}
          onClose={() => setViewerIndex(null)}
          onIndexChange={setViewerIndex}
        />
      )}
    </>
  );
}

// ============================================================================
// Category icon mapping — each category code gets a contextual icon
// ============================================================================

function CategoryIcon({
  category,
  className,
}: {
  category: AttachmentCategory;
  className?: string;
}) {
  const props = { className };
  switch (category) {
    case AttachmentCategory.usa_marks:
    case AttachmentCategory.property_marks:
      return <PaintBucket {...props} />;
    case AttachmentCategory.proposed_location:
      return <MapPin {...props} />;
    case AttachmentCategory.install_before:
      return <ArrowDown {...props} />;
    case AttachmentCategory.install_after:
      return <ArrowUp {...props} />;
    case AttachmentCategory.access_point:
      return <CircleDot {...props} />;
    case AttachmentCategory.before_work:
    case AttachmentCategory.after_work:
      return <ClipboardList {...props} />;
    case AttachmentCategory.damaged_equipment:
      return <Wrench {...props} />;
    case AttachmentCategory.traffic_location:
      return <Car {...props} />;
    case AttachmentCategory.other_entry:
      return <Images {...props} />;
    default:
      return <Camera {...props} />;
  }
}

// ============================================================================
// CategoryRow — a single category inside the modal: state + thumbnails + add button
// ============================================================================

function CategoryRow({
  category,
  requirement,
  photos,
  inFlight,
  editable,
  uploading,
  deletingIds,
  onCamera,
  onBrowse,
  onDelete,
  onCancelInFlight,
  onViewPhoto,
}: {
  category: AttachmentCategory;
  requirement: EntryCategoryRequirement;
  photos: EntryAttachment[];
  inFlight: ScopedUploadStatus[];
  editable: boolean;
  uploading: boolean;
  /** Photo ids with a DELETE in flight (see use-attachment-slot). */
  deletingIds: Set<number>;
  onCamera: () => void;
  onBrowse: () => void;
  onDelete: (id: number) => void;
  onCancelInFlight: (localId: string) => void;
  onViewPhoto: (photoId: number) => void;
}) {
  const required = requirement.required;
  const minCount = requirement.minCount;
  const satisfied = photos.length >= minCount;
  const unsatisfiedRequired = required && !satisfied;
  const satisfiedRequired = required && satisfied;

  const meta = AttachmentCategoryMeta[category];
  const label = meta.label;
  const description = meta.description;

  const canAct = editable && !uploading;
  const iconColor = unsatisfiedRequired
    ? "text-red-600"
    : satisfiedRequired
      ? "text-green-600"
      : "text-gray-500";

  return (
    <div
      className={cn(
        "rounded-md border p-3 space-y-2",
        unsatisfiedRequired
          ? "border-red-300 bg-red-50/40"
          : satisfiedRequired
            ? "border-green-300 bg-green-50/40"
            : "border-gray-200 bg-gray-50/40",
      )}
    >
      <div className="flex items-start gap-2">
        <CategoryIcon category={category} className={cn("w-4 h-4 shrink-0 mt-0.5", iconColor)} />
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
              {label}
            </span>
            {required && (
              <span
                className={cn(
                  "text-[10px] font-semibold uppercase tracking-wide",
                  unsatisfiedRequired ? "text-red-700" : "text-green-700",
                )}
              >
                Required
              </span>
            )}
            {photos.length > 0 && (
              <span className="text-[11px] text-gray-500">
                {photos.length}
                {minCount > 0 ? ` / ${minCount}` : ""}
              </span>
            )}
          </div>
          <p className="text-[11px] text-gray-500 leading-tight mt-0.5">{description}</p>
        </div>

        {/* Camera / Browse button pair — always visible when editable */}
        {canAct && (
          <div className="flex shrink-0 rounded-md border border-gray-300 overflow-hidden shadow-sm">
            <button
              type="button"
              onClick={onCamera}
              className="flex items-center gap-1 px-3.5 py-2.5 text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 active:bg-gray-100 transition-colors"
              title="Take photo"
            >
              <Camera className="w-4.5 h-4.5" />
            </button>
            <div className="w-px bg-gray-300" />
            <button
              type="button"
              onClick={onBrowse}
              className="flex items-center gap-1 px-3.5 py-2.5 text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 active:bg-gray-100 transition-colors"
              title="Choose file"
            >
              <ImagePlus className="w-4.5 h-4.5" />
            </button>
          </div>
        )}
      </div>

      {(photos.length > 0 || inFlight.length > 0) && (
        <div className="flex gap-2 flex-wrap">
          {photos.map((p) => (
            <PhotoThumb
              key={p.id}
              photo={p}
              editable={editable}
              deleting={deletingIds.has(p.id)}
              onDelete={() => onDelete(p.id)}
              onView={() => onViewPhoto(p.id)}
            />
          ))}
          {inFlight.map((item) => (
            <InFlightThumb
              key={item.localId}
              item={item}
              editable={editable}
              onCancel={() => onCancelInFlight(item.localId)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================================================
// InFlightThumb — 56px placeholder for an upload that's still running
// (queued, uploading, or completing). Same footprint as PhotoThumb so
// it slots into the strip without reflow when the real attachment
// lands and the parent's prop catches up. Shows progress; the × cancels
// the upload via queue.cancel().
// ============================================================================

function InFlightThumb({
  item,
  editable,
  onCancel,
}: {
  item: ScopedUploadStatus;
  editable: boolean;
  onCancel: () => void;
}) {
  const pct = Math.round(item.progress * 100);
  // pending_auth shares the failed (amber, action-needed) treatment
  // but labels as resumable — the row is parked, not lost.
  const authParked = item.status === "pending_auth";
  const failed = item.status === "failed" || authParked;
  const finalizing = item.status === "completing";
  return (
    <div className="relative group" onClick={(e) => e.stopPropagation()}>
      <div
        className={cn(
          "w-14 h-14 rounded border flex flex-col items-center justify-center gap-0.5 relative overflow-hidden",
          failed ? "border-amber-300 bg-amber-50" : "border-gray-300 bg-gray-100",
        )}
        title={
          authParked
            ? "Session expired — sign in and the upload resumes"
            : failed
              ? (item.error ?? "Upload failed")
              : finalizing
                ? `${item.fileName} — finalizing`
                : `${item.fileName} — ${pct}%`
        }
      >
        {failed ? (
          <span className="text-[9px] font-semibold text-amber-700 uppercase tracking-wide">
            {authParked ? "Sign in" : "Failed"}
          </span>
        ) : (
          <>
            <Loader2 className="h-5 w-5 text-gray-400 animate-spin" />
            <span className="text-[9px] font-medium text-gray-500 tabular-nums">
              {finalizing ? "Final" : `${pct}%`}
            </span>
            <div className="absolute bottom-0 left-0 right-0 h-1 bg-gray-200">
              <div
                className={cn("h-full", finalizing ? "bg-blue-400 animate-pulse" : "bg-blue-600")}
                style={{ width: `${finalizing ? 100 : pct}%` }}
              />
            </div>
          </>
        )}
      </div>
      {editable && (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }}
          className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-white border border-gray-300 shadow-sm text-gray-600 hover:text-red-600 hover:border-red-400 flex items-center justify-center"
          title="Cancel upload"
        >
          <X className="w-3 h-3" />
        </button>
      )}
    </div>
  );
}

// ============================================================================
// PhotoThumb — 56px thumbnail with × to delete (modal-sized)
// ============================================================================

function PhotoThumb({
  photo,
  editable,
  deleting,
  onDelete,
  onView,
}: {
  photo: EntryAttachment;
  editable: boolean;
  /** DELETE in flight for this photo — dim the thumb, swap the × for
   *  a spinner, and refuse further taps. Without the cue + guard,
   *  operators double-tapped and fired duplicate DELETEs. */
  deleting: boolean;
  onDelete: () => void;
  onView: () => void;
}) {
  // Stop event propagation so clicks inside here don't trigger the
  // parent card's onCamera/onBrowse handler.
  return (
    <div className="relative group" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (!deleting) onView();
        }}
        className={cn("block", deleting && "opacity-40 pointer-events-none")}
      >
        <AttachmentThumb attachment={photo} size={56} />
      </button>
      {editable && (
        <button
          type="button"
          disabled={deleting}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onDelete();
          }}
          className={cn(
            "absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-white border shadow-sm flex items-center justify-center",
            deleting
              ? "border-gray-300 text-gray-400 cursor-default"
              : "border-gray-300 text-gray-600 hover:text-red-600 hover:border-red-400",
          )}
          title={deleting ? "Removing…" : "Remove attachment"}
        >
          {deleting ? <Loader2 className="w-3 h-3 animate-spin" /> : <X className="w-3 h-3" />}
        </button>
      )}
    </div>
  );
}
