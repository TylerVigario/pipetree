/**
 * Unified upload helper for the Attachment table. Single entry point
 * called from the resumable-upload `complete` handler after chunks
 * have been assembled into a `File`. See docs/platform/attachments.md
 * + docs/platform/resumable-uploads.md.
 *
 * Pre-chunked-uploads, three FormData routes called directly into a
 * `saveAttachmentFromFormData` wrapper. Those routes are gone; every
 * upload now goes through `/api/attachments/init` → chunk PUTs →
 * `/complete`, so this module no longer cares about FormData.
 */

import path from "node:path";
import fs from "node:fs/promises";
import { randomUUID } from "node:crypto";
import * as Sentry from "@sentry/nextjs";
import prisma from "@/lib/db";
import { STORAGE_PATH } from "@/lib/settings";
import { saveImageUpload, SaveImageUploadError } from "@/lib/files/save-image-upload";
import { extractPdfMetadata } from "@/lib/files/pdf-metadata";
import type { PhotoCaptureMetadata } from "@/lib/files/photo-metadata";
import { resolveFileMimeWithSniff, isImageMime } from "@/lib/files/file-formats";
import {
  AttachmentCategory,
  AttachmentCategoryAllowedFileTypes,
  AttachmentCategoryMeta,
  EventAction,
  EventTargetType,
  FileType,
} from "@/lib/enum-metadata";
import { recordEvent, type EventActor, type EventRequestContext } from "@/lib/audit/record-event";

export type AttachmentScope =
  | { kind: "submission"; submissionId: number }
  | { kind: "entry"; submissionId: number; entryId: number }
  | { kind: "draft"; submissionId: number; draftId: number };

/** Typed core input — already-parsed equivalents of FormData fields. */
export interface SaveAttachmentInput {
  scope: AttachmentScope;
  file: File;
  category: AttachmentCategory;
  caption: string | null;
  /** Pre-parsed for image uploads. The chunked-upload `complete` route
   *  reads this from `UploadSession.imageMetadata` (collected at init
   *  time on the client). The FormData wrapper parses it from form
   *  fields. Pass null for non-image uploads. */
  imageMetadata: PhotoCaptureMetadata | null;
  /** The chunked-upload session id that produced this attachment, when the
   *  upload came through the resumable path. Persisted (unique) so `/complete`
   *  is idempotent — a finalize-race loser looks the attachment up by it. Null
   *  for legacy/direct (FormData) uploads. */
  uploadId?: string | null;
  /** When provided, an `attachment_uploaded` Event row is written in
   *  the same transaction as the attachment row insert so the audit
   *  row and the create commit (or roll back) together. Caller is
   *  responsible for the policy decision of whether to audit at all
   *  (e.g., draft-scope uploads currently aren't audited). */
  auditEvent?: {
    actor: EventActor;
    request: EventRequestContext;
  };
}

/**
 * Thrown for client-fault validation failures. Routes catch it and
 * map `httpStatus` directly to the response.
 */
export class SaveAttachmentError extends Error {
  constructor(
    public httpStatus: number,
    message: string,
  ) {
    super(message);
    this.name = "SaveAttachmentError";
  }
}

/**
 * Map a resolved MIME to the FileType enum value that owns it. Returns
 * null if the MIME isn't supported by any FileType (caller should reject).
 */
function fileTypeForMime(mime: string): FileType | null {
  if (mime.startsWith("image/")) return FileType.image;
  if (mime === "application/pdf") return FileType.pdf;
  if (mime.startsWith("video/")) return FileType.video;
  return null;
}

/**
 * Save an already-buffered upload as an Attachment + the matching kind
 * sidecar, in a single Prisma transaction.
 */
export async function saveAttachment(input: SaveAttachmentInput) {
  const { scope, file, category, caption, imageMetadata } = input;

  if (caption && caption.length > 500) {
    throw new SaveAttachmentError(400, "Caption too long (max 500 chars)");
  }

  const categoryScope = AttachmentCategoryMeta[category]?.scope;
  if (!categoryScope) {
    throw new SaveAttachmentError(400, "Invalid category");
  }
  if (categoryScope === "submission" && scope.kind !== "submission") {
    throw new SaveAttachmentError(400, "Submission category used in entry context");
  }
  if (categoryScope === "entry" && scope.kind === "submission") {
    throw new SaveAttachmentError(400, "Entry category used in submission context");
  }
  // Resolve MIME via file.type → extension → magic-byte sniff. Then
  // check it against the category's allowed-types set, which lives as a
  // code-side map in `enum-metadata.ts` (no DB query).
  const mime = await resolveFileMimeWithSniff(file);
  const kindCode = fileTypeForMime(mime);
  if (!kindCode) {
    throw new SaveAttachmentError(400, `Unsupported file type: ${mime || "unknown"}`);
  }
  // Widen to `readonly FileType[]` so `.includes()` accepts the full
  // `FileType` union — the `as const` literal on the source map narrows
  // each entry's element type to the categories actually listed, which
  // would reject e.g. `FileType.video` even though that's exactly the
  // check we want to perform.
  const allowedTypes: readonly FileType[] = AttachmentCategoryAllowedFileTypes[category];
  if (!allowedTypes.includes(kindCode)) {
    throw new SaveAttachmentError(
      400,
      `${kindCode.toUpperCase()} files are not allowed in category "${category}"`,
    );
  }

  // Image uploads MUST carry capture metadata. The chunked-upload init
  // route persists it on UploadSession; the FormData wrapper parses it
  // from the form. Either way, by the time we get here, an image
  // upload has populated metadata or the call is malformed.
  if (kindCode === "image" && !imageMetadata) {
    throw new SaveAttachmentError(400, "imageMetadata is required for image uploads");
  }

  // Path layout per docs/platform/attachments.md "Path layout".
  // Enum values are constrained to `[a-z_]+`, so the regex check is a
  // defensive no-op but kept here for tamper resistance.
  if (!/^[a-zA-Z0-9_-]+$/.test(category)) {
    throw new SaveAttachmentError(400, "Invalid category code");
  }
  const storageSubdir =
    scope.kind === "submission"
      ? `submissions/${scope.submissionId}/${category}`
      : scope.kind === "entry"
        ? `submissions/${scope.submissionId}/entries/${scope.entryId}/${category}`
        : `submissions/${scope.submissionId}/drafts/${scope.draftId}/${category}`;

  // Disk filename stem. UUID is collision-free under concurrent
  // writes (any two uploads race-safe regardless of single-flight
  // assumptions in the upstream queue). Files land at
  // `<storageSubdir>/<stem>.<ext>` + the `_opt` / `_thumb` variants
  // alongside.
  //
  // Render order is `createdAt` (set by Prisma's @default(now())) —
  // no separate sortOrder column or MAX+1 aggregate. Attachments
  // aren't drag-reorderable, so creation order is the only meaningful
  // ordering.
  const stem = randomUUID();

  // Disk write. saveImageUpload handles HEIC → JPEG and image variants.
  // PDFs pass through unchanged. Slot allowed-types validation above
  // is the source of truth on what kinds reach this point.
  let saved;
  try {
    saved = await saveImageUpload({ file, storageSubdir, stem });
  } catch (err) {
    if (err instanceof SaveImageUploadError) {
      throw new SaveAttachmentError(400, err.message);
    }
    throw err;
  }

  const isImage = isImageMime(saved.converted ? "image/jpeg" : saved.mime);
  const isPdf = saved.mime === "application/pdf";

  let pdfMeta: Awaited<ReturnType<typeof extractPdfMetadata>> | null = null;
  if (isPdf) {
    try {
      const buf = await fs.readFile(path.join(STORAGE_PATH, saved.relativePath));
      pdfMeta = await extractPdfMetadata(buf);
    } catch (err) {
      console.error("[Attachments] PDF probe failed:", err);
      // Non-fatal — leave pdfMetadata unpopulated. Capture so we
      // know the rate of corrupt-PDF uploads vs PDF-extractor bugs;
      // a spike on a specific scope or filesize range points at a
      // real upstream issue worth investigating.
      Sentry.captureMessage("attachments.pdf_probe_failed", {
        level: "warning",
        tags: { area: "attachments", stage: "pdf-probe" },
        extra: {
          scope: scope.kind,
          fileName: file.name,
          fileSize: saved.fileSize,
          error: err instanceof Error ? err.message : String(err),
        },
      });
    }
  }

  let attachment;
  try {
    attachment = await prisma.$transaction(async (tx) => {
      const created = await tx.attachment.create({
        data: {
          submissionId: scope.submissionId,
          entryId: scope.kind === "entry" ? scope.entryId : null,
          draftId: scope.kind === "draft" ? scope.draftId : null,
          category,
          filePath: saved.relativePath,
          // Operator-visible filename. Falls back to a generic when
          // the upload came in without one (iOS Safari camera capture
          // path occasionally produces empty File.name); the UUID
          // stem isn't user-friendly so we surface a readable default.
          // Use the resolved kind code so a PDF without a name shows
          // `pdf.pdf` instead of the misleading `image.pdf`.
          fileName: file.name || `${kindCode}${saved.ext}`,
          fileSize: saved.fileSize,
          fileType: kindCode,
          caption,
          uploadId: input.uploadId ?? null,
        },
        include: { imageMetadata: true, pdfMetadata: true },
      });

      let result: typeof created = created;

      if (isImage && imageMetadata) {
        const im = await tx.imageMetadata.create({
          data: {
            attachmentId: created.id,
            capturedAt: imageMetadata.capturedAt,
            captureSource: imageMetadata.captureSource,
            latitude: imageMetadata.latitude,
            longitude: imageMetadata.longitude,
            gpsAccuracy: imageMetadata.gpsAccuracy,
            heading: imageMetadata.heading,
            headingAccuracy: imageMetadata.headingAccuracy,
            pitch: imageMetadata.pitch,
            orientation: imageMetadata.orientation,
          },
        });
        result = { ...created, imageMetadata: im };
      } else if (pdfMeta) {
        const pm = await tx.pdfMetadata.create({
          data: {
            attachmentId: created.id,
            pageCount: pdfMeta.pageCount,
            title: pdfMeta.title,
            author: pdfMeta.author,
            latitude: pdfMeta.latitude,
            longitude: pdfMeta.longitude,
          },
        });
        result = { ...created, pdfMetadata: pm };
      }

      // Bump the parent entry/draft's updatedAt so the delta endpoint
      // surfaces this entry/draft as upserted (carrying the new
      // attachment in its nested `attachments` list). Submission-scope
      // attachments don't need this — they ride their own
      // `attachments.createdAt > since` cursor on the delta endpoint.
      // Inside the tx so the touch, the Attachment row, the sidecar,
      // and the audit Event all commit together; pre-fix this ran
      // post-tx, so a touch failure left a committed Attachment +
      // Event with an unlinked file (the catch unlinks).
      if (scope.kind === "entry") {
        await tx.submissionEntry.update({
          where: { id: scope.entryId },
          data: { updatedAt: new Date() },
        });
      } else if (scope.kind === "draft") {
        await tx.draftEntry.update({
          where: { id: scope.draftId },
          data: { updatedAt: new Date() },
        });
      }

      if (input.auditEvent) {
        await recordEvent({
          client: tx,
          action: EventAction.attachment_uploaded,
          target: { type: EventTargetType.attachment, id: created.id },
          payload: { after: result },
          actor: input.auditEvent.actor,
          request: input.auditEvent.request,
        });
      }

      return result;
    });
  } catch (err) {
    await unlinkSavedFiles(saved.relativePath);
    throw err;
  }

  return attachment;
}

/** Best-effort cleanup of an orphaned upload (main + image variants). */
async function unlinkSavedFiles(relativePath: string) {
  const abs = path.join(STORAGE_PATH, relativePath);
  for (const target of [
    abs,
    abs.replace(/(\.\w+)$/, "_opt.jpg"),
    abs.replace(/(\.\w+)$/, "_thumb.jpg"),
  ]) {
    try {
      await fs.unlink(target);
    } catch {
      // Ignore — variant may not exist (PDF) or main may already be gone.
    }
  }
}
