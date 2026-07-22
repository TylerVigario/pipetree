/**
 * Shared byte-serving core for attachment GET routes. Two callers,
 * each responsible for its OWN authorization before delegating here:
 *
 *   - `/api/attachments/[id]` — session callers, canAccessSubmission
 *   - `/api/share/[token]/attachments/[id]` — anonymous share-token
 *     callers, attachment-belongs-to-shared-submission
 *
 * Variant discipline per docs/platform/file-storage.md § "Image
 * variants": image originals are never served (400 without a
 * variant); non-images have no variants (400 with one). Path
 * containment is re-validated as defense-in-depth even though
 * `filePath` comes from a vetted DB row.
 */

import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import { apiError, badRequest, notFound } from "@/lib/api-error";
import { STORAGE_PATH } from "@/lib/settings";
import { getMimeFromExtension } from "@/lib/files/file-formats";

export const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"]);

export async function serveAttachmentBytes(
  filePath: string,
  opts: { variant: string | null; download: boolean },
): Promise<Response> {
  const { variant, download } = opts;
  if (variant != null && variant !== "opt" && variant !== "thumb") {
    return badRequest("variant must be 'opt' or 'thumb'");
  }

  const ext = path.extname(filePath).toLowerCase();
  const isImage = IMAGE_EXTS.has(ext);
  if (isImage && variant == null) {
    return badRequest("Image attachments require variant=opt or variant=thumb");
  }
  if (!isImage && variant != null) {
    return badRequest("Non-image attachments do not have variants");
  }

  const relativePath = isImage ? filePath.replace(/(\.\w+)$/, `_${variant}.jpg`) : filePath;

  const resolvedStoragePath = path.resolve(STORAGE_PATH);
  const fullPath = path.resolve(path.join(resolvedStoragePath, relativePath));
  const rel = path.relative(resolvedStoragePath, fullPath);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    return apiError(500, "Internal Error", "Stored filePath escapes storage root");
  }

  let fileBuffer: Buffer;
  try {
    fileBuffer = await fs.readFile(fullPath);
  } catch {
    return notFound("File");
  }

  const fileExt = path.extname(fullPath).toLowerCase();
  const contentType = getMimeFromExtension(fileExt) || "application/octet-stream";

  const headers: Record<string, string> = {
    "Content-Type": contentType,
    "Content-Length": fileBuffer.length.toString(),
    "Cache-Control": "private, max-age=86400",
  };
  if (download) {
    headers["Content-Disposition"] = `attachment; filename="${path.basename(fullPath)}"`;
  }

  return new NextResponse(new Uint8Array(fileBuffer), { status: 200, headers });
}
