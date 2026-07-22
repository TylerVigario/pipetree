/**
 * File format constants and utilities for handling MIME types, extensions, and conversions.
 * Used by upload API, email processor, file serving, and rejected approval.
 */

import path from "path";

// ============================================================================
// MIME Types and Extensions
// ============================================================================

// All supported image MIME types
export const IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/heic",
  "image/heif",
  "image/webp",
] as const;

// HEIC/HEIF types that need conversion to JPEG for browser compatibility
export const HEIC_MIME_TYPES = ["image/heic", "image/heif"] as const;

// HEIC/HEIF file extensions
export const HEIC_EXTENSIONS = [".heic", ".heif"] as const;

// All allowed content types for uploads (PDF + images)
export const ALLOWED_CONTENT_TYPES = ["application/pdf", ...IMAGE_MIME_TYPES] as const;

// MIME type to file extension mapping
export const MIME_TO_EXTENSION: Record<string, string> = {
  "application/pdf": ".pdf",
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "image/webp": ".webp",
};

// File extension to MIME type mapping (for serving files)
export const EXTENSION_TO_MIME: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".webp": "image/webp",
};

// HEIC/HEIF to JPEG conversion quality

// HEIC/HEIF to JPEG conversion quality
export const HEIC_CONVERSION_QUALITY = 95;

/**
 * Get file extension from MIME type
 */
export function getExtensionFromMime(mimeType: string): string {
  return MIME_TO_EXTENSION[mimeType] || ".bin";
}

/**
 * Get file extension from MIME type after HEIC conversion.
 * HEIC/HEIF types return .jpg since they are converted to JPEG for browser compatibility.
 */
export function getSavedExtension(mimeType: string): string {
  if (needsHeicConversion(mimeType)) {
    return ".jpg";
  }
  return MIME_TO_EXTENSION[mimeType] || ".bin";
}

/**
 * Get MIME type from file extension
 */
export function getMimeFromExtension(extension: string): string | undefined {
  return EXTENSION_TO_MIME[extension.toLowerCase()];
}

/**
 * Check if a MIME type is an image
 */
export function isImageMime(mimeType: string): boolean {
  return IMAGE_MIME_TYPES.includes(mimeType as (typeof IMAGE_MIME_TYPES)[number]);
}

/**
 * Check if a MIME type needs HEIC conversion
 */
export function needsHeicConversion(mimeType: string): boolean {
  return HEIC_MIME_TYPES.includes(mimeType as (typeof HEIC_MIME_TYPES)[number]);
}

/**
 * Check if a file extension needs HEIC conversion
 */
export function extensionNeedsHeicConversion(extension: string): boolean {
  return HEIC_EXTENSIONS.includes(extension.toLowerCase() as (typeof HEIC_EXTENSIONS)[number]);
}

/**
 * Resolve the effective MIME type for a file.
 * Falls back to extension-based lookup when the MIME type is empty or generic
 * (e.g. iPhone HEIC uploads often send an empty MIME type).
 */
export function resolveFileMime(mimeType: string, fileName: string): string {
  if (mimeType && mimeType !== "application/octet-stream") return mimeType;
  const ext = path.extname(fileName).toLowerCase();
  return EXTENSION_TO_MIME[ext] || mimeType;
}

/**
 * Check if a content type is allowed for uploads
 */
export function isAllowedContentType(contentType: string): boolean {
  return ALLOWED_CONTENT_TYPES.includes(contentType as (typeof ALLOWED_CONTENT_TYPES)[number]);
}

// HEIC/HEIF ftyp brands (ISO BMFF). iPhones typically emit `heic`
// for still photos and `mif1` for the container envelope; include
// the full set so any conforming encoder is recognized.
const HEIC_FTYP_BRANDS = new Set(["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs"]);
const HEIF_FTYP_BRANDS = new Set(["mif1", "msf1"]);

/**
 * Sniff the MIME type from a file's leading bytes. Used as the final
 * fallback when both the browser-supplied MIME and the filename
 * extension are absent — the usual culprit is iOS Safari's live
 * camera capture returning a File with empty `.type` and empty
 * `.name`, but it also catches any future non-browser uploader that
 * sends raw bytes with sparse metadata.
 *
 * Returns "" when no signature matches.
 */
export function sniffMimeFromBytes(bytes: Uint8Array): string {
  if (bytes.length < 12) return "";
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  // WebP: "RIFF" at 0..3, "WEBP" at 8..11
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  // HEIC/HEIF: "ftyp" at 4..7, then 4-char brand at 8..11
  if (bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (HEIC_FTYP_BRANDS.has(brand)) return "image/heic";
    if (HEIF_FTYP_BRANDS.has(brand)) return "image/heif";
  }
  // PDF: "%PDF"
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    return "application/pdf";
  }
  return "";
}

/**
 * Resolve the effective MIME type for a File, preferring the bytes
 * over the metadata. Order:
 *   1. Magic-byte sniff of the first 16 bytes (the truth)
 *   2. Browser-supplied `file.type` (when sniff didn't match a known
 *      signature — e.g. video, future formats)
 *   3. Extension-derived MIME
 *
 * Why bytes-first: clients lie. Android pickers sometimes hand back a
 * PDF with `file.type === ""` (which earlier code defaulted to
 * `image/jpeg`), or rare combinations where the browser fills in a
 * stale type from a previous selection. A metadata-first chain
 * propagates the lie all the way through `/init` → `UploadSession` →
 * `/complete` → `saveAttachment`, ending in a row labeled "image"
 * with PDF bytes on disk and the variant generator silently failing.
 * Sniffing first costs one 16-byte read per upload and protects every
 * downstream consumer (slot validation, FileType lookup, variant
 * generation) from a wrong label without each having to re-verify.
 *
 * Use this on the server side when you have the raw File/Blob in
 * hand and want to gate the upload. Async because step 1 reads bytes.
 */
export async function resolveFileMimeWithSniff(file: File | Blob): Promise<string> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const sniffed = sniffMimeFromBytes(head);
  if (sniffed) return sniffed;
  const type = file.type ?? "";
  const name = "name" in file ? file.name : "";
  return resolveFileMime(type, name);
}
