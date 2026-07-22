/**
 * Disk-write helper for an uploaded attachment file.
 *
 * Sits below `saveAttachment` (lib/attachments/save-attachment.ts),
 * which owns slot validation, sidecar creation, and the DB
 * transaction. This helper is pure I/O: HEIC→JPEG normalization,
 * deterministic filename, write to disk, image-variant generation.
 * Allowed-types validation lives upstream — by the time we get here,
 * the slot has already approved the MIME, so we just need a valid
 * file format we know how to handle on disk.
 */

import path from "path";
import fs from "fs/promises";
import * as Sentry from "@sentry/nextjs";
import { atomicWriteFile } from "./atomic-write";
import { buildPhotoVariants } from "./photo-variants";
import { STORAGE_PATH } from "@/lib/settings";
import {
  resolveFileMimeWithSniff,
  isImageMime,
  isAllowedContentType,
  getExtensionFromMime,
} from "@/lib/files/file-formats";
import { convertToJpegIfNeeded } from "@/lib/files/image-convert";

export interface SaveImageUploadInput {
  /** The uploaded File from FormData. */
  file: File;
  /** Storage subdirectory below STORAGE_PATH (caller composes). */
  storageSubdir: string;
  /** Filename stem (without extension). The original lands at
   *  `<storageSubdir>/<stem>.<ext>`; image variants land at
   *  `<stem>_opt.jpg` + `<stem>_thumb.jpg` alongside. Caller picks the
   *  stem — typically a UUID — so concurrent writes in the same
   *  (scope, category) bucket can't collide on disk. */
  stem: string;
}

export interface SaveImageUploadResult {
  /** Path relative to STORAGE_PATH — what to store as Attachment.filePath. */
  relativePath: string;
  /** Final byte length after HEIC conversion (if any). */
  fileSize: number;
  /** Resolved MIME type (useful for the FileType lookup upstream). */
  mime: string;
  /** The extension that ended up on disk (".jpg", ".pdf", etc.). */
  ext: string;
  /** True if the file was HEIC and got transcoded to JPEG. */
  converted: boolean;
}

/**
 * Result types for thrown validation errors. Callers catch
 * SaveImageUploadError and map .code to an HTTP status.
 */
export class SaveImageUploadError extends Error {
  constructor(
    public code: "invalid_mime" | "invalid_path" | "disk_full" | "permission" | "disk_error",
    message: string,
  ) {
    super(message);
    this.name = "SaveImageUploadError";
  }
}

/**
 * Write the uploaded file to disk and return the persistence details.
 * Rejects MIMEs we don't recognize on disk (defensive — slot
 * validation upstream is the source of truth on what's allowed).
 */
export async function saveImageUpload(input: SaveImageUploadInput): Promise<SaveImageUploadResult> {
  const { file, storageSubdir, stem } = input;

  // Resolve MIME from the File's type → extension → magic bytes.
  // The magic-byte fallback catches iOS Safari's camera-capture path
  // where both .type and .name come through empty.
  const mime = await resolveFileMimeWithSniff(file);

  // Defense in depth — slot allowed-types check happened upstream, but
  // refuse to write a file we have no on-disk handler for.
  if (!isAllowedContentType(mime) && !isImageMime(mime)) {
    throw new SaveImageUploadError(
      "invalid_mime",
      `File "${file.name}" is not a supported file type`,
    );
  }

  // HEIC → JPEG via libheif-js (decode) + sharp (encode)
  const rawBuffer = Buffer.from(await file.arrayBuffer());
  let finalBuffer: Buffer = rawBuffer;
  let ext = getExtensionFromMime(mime);
  let converted = false;
  const maybeConverted = await convertToJpegIfNeeded(rawBuffer, mime);
  if (maybeConverted !== rawBuffer) {
    finalBuffer = maybeConverted;
    ext = ".jpg";
    converted = true;
  }

  // Caller-provided stem (typically a UUID) — collision-free under
  // concurrent writes to the same (scope, category) bucket. Variants
  // share the stem; see the variant block below.
  const filename = `${stem}${ext}`;
  const storageDir = path.join(STORAGE_PATH, storageSubdir);
  const diskPath = path.join(storageDir, filename);

  // Validate the resolved path doesn't escape STORAGE_PATH
  const resolvedStorage = path.resolve(STORAGE_PATH);
  if (!path.resolve(diskPath).startsWith(resolvedStorage + path.sep)) {
    throw new SaveImageUploadError("invalid_path", "Storage path escapes root");
  }

  try {
    await fs.mkdir(storageDir, { recursive: true });
    await atomicWriteFile(diskPath, finalBuffer);
  } catch (err) {
    // Clean up partial file if mkdir succeeded but write failed
    try {
      await fs.unlink(diskPath);
    } catch {}
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOSPC") {
      throw new SaveImageUploadError("disk_full", "Server storage is full");
    }
    if (code === "EACCES") {
      throw new SaveImageUploadError("permission", "Storage permission denied");
    }
    throw new SaveImageUploadError("disk_error", `Failed to write file: ${code ?? "unknown"}`);
  }

  const relativePath = `${storageSubdir}/${filename}`;

  // Generate optimized + thumbnail variants for image files (not PDFs).
  // Written alongside the original: <stem>_opt.jpg, <stem>_thumb.jpg.
  // Blocking — the 150-300ms cost is noise relative to the upstream
  // upload on mobile. Variant generation is best-effort: the catch
  // below logs + Sentry-reports failures but keeps the original on
  // disk, and downstream image consumers fall back to the original
  // when the `_opt` / `_thumb` variants are missing.
  if (isImageMime(converted ? "image/jpeg" : mime)) {
    const optName = `${stem}_opt.jpg`;
    const thumbName = `${stem}_thumb.jpg`;
    try {
      const { opt, thumb } = await buildPhotoVariants(finalBuffer);
      await Promise.all([
        atomicWriteFile(path.join(storageDir, optName), opt),
        atomicWriteFile(path.join(storageDir, thumbName), thumb),
      ]);
    } catch (err) {
      console.error(
        `[Files] Variant generation failed for ${relativePath}:`,
        (err as Error).message,
      );
      // Non-fatal: the original file is on disk and the UI falls
      // back to it when `_opt` / `_thumb` are missing — but the
      // fallback is the full-resolution image, which can be 5-20 MB
      // for a phone photo. A spike on a particular MIME or file
      // size points at a sharp/libvips edge case worth fixing.
      Sentry.captureMessage("attachments.variants_failed", {
        level: "warning",
        tags: { area: "attachments", stage: "variant-generation" },
        extra: {
          relativePath,
          mime: converted ? "image/jpeg" : mime,
          fileSize: finalBuffer.length,
          error: (err as Error).message,
        },
      });
    }
  }

  return {
    relativePath,
    fileSize: finalBuffer.length,
    mime,
    ext,
    converted,
  };
}
