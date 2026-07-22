/**
 * Client-side File normalization for uploads.
 *
 * Two browser quirks need handling:
 *
 *   1. iOS Safari's `<input type="file" capture>` for live camera
 *      capture returns a `File` with empty `.type` AND empty/
 *      extensionless `.name`. The defaults below (`image/jpeg`,
 *      `camera-{ts}.jpg`) match what iOS produces in practice.
 *
 *   2. Some Android file pickers return a `File` with the right
 *      `.name` (including extension) but blank `.type`. Defaulting
 *      type to `image/jpeg` for THESE would mislabel a PDF as an
 *      image — the server then runs the image pipeline on PDF bytes
 *      and stores `Attachment.fileType: "image"` for what's actually
 *      a PDF. The thumb strip then rendered the image branch and
 *      requested a non-existent `_thumb.jpg`. Derive type from the
 *      extension when one is present.
 *
 * Files that already have both fields populated pass through
 * unchanged (no copy, no allocation).
 */

/** Map known extensions to MIME types. Covers everything in the
 *  current `FileType` seed plus the few image variants the server
 *  accepts. Unknown extensions fall through to the default. */
const EXTENSION_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  gif: "image/gif",
  pdf: "application/pdf",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
};

function mimeFromName(name: string): string | null {
  const lastDot = name.lastIndexOf(".");
  if (lastDot < 0 || lastDot === name.length - 1) return null;
  const ext = name.slice(lastDot + 1).toLowerCase();
  return EXTENSION_MIME[ext] ?? null;
}

export function normalizeFileForUpload(file: File): File {
  const hasType = file.type && file.type !== "application/octet-stream";
  const hasExt = file.name?.includes(".");
  if (hasType && hasExt) return file;

  // Derive type from extension when possible — covers the Android-
  // picker case where `.name` has `.pdf` but `.type` is blank.
  const inferredType = hasExt ? mimeFromName(file.name) : null;

  const name = hasExt ? file.name : `camera-${Date.now()}.jpg`;
  const type = hasType ? file.type : (inferredType ?? "image/jpeg");
  return new File([file], name, { type, lastModified: file.lastModified });
}
