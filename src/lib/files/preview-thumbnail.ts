/**
 * Downsampled-at-decode thumbnail for an image File. Used by the
 * upload UIs' optimistic preview rows on mobile.
 *
 * Why: `URL.createObjectURL(file)` + `<img src=...>` makes the
 * browser decode the FULL-resolution image regardless of display
 * size — a 12-MP photo allocates ~50 MB of decoded RGBA bitmap, a
 * 48-MP one ~200 MB. Holding several of these for a multi-file
 * pending list trips the iOS PWA OS-kill memory threshold.
 *
 * `createImageBitmap` with `resizeWidth`/`resizeHeight` does the
 * downsample at decode — the full-res bitmap is never allocated.
 * Drawing the resulting bitmap to a canvas and exporting as a
 * data URL gives us a ~10 KB string suitable for an <img src>,
 * with no underlying File reference to keep alive.
 */

const DEFAULT_THUMB_PX = 64; // 32px display × 2x for retina
const DEFAULT_QUALITY = 0.6;

/**
 * Decode `file` at a small size and return a data-URL thumbnail
 * suitable for an `<img src>`. Returns `null` when the input
 * isn't decodable as an image (HEIC on Chrome, corrupt files,
 * non-image MIME, etc.) — caller should fall back to a non-image
 * placeholder.
 *
 * Safe to call concurrently. Cheap: the decoded bitmap is closed
 * immediately, the canvas is local to the call, and the returned
 * string is the only thing that outlives the function.
 */
export async function buildPreviewThumbnail(
  file: File,
  size: number = DEFAULT_THUMB_PX,
): Promise<string | null> {
  if (typeof createImageBitmap === "undefined") return null;
  if (!file.type.startsWith("image/")) return null;

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, {
      resizeWidth: size,
      resizeHeight: size,
      resizeQuality: "low",
    });
  } catch {
    // HEIC on Chrome, decoder failure, etc. Caller renders a
    // generic icon instead.
    return null;
  }

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    bitmap.close();
    return null;
  }
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();

  // toDataURL returns a string; no underlying GC'able resource
  // beyond the string itself. Quality 0.6 is fine for a 64-px
  // thumb — visible jpeg artifacts are sub-pixel at this size.
  return canvas.toDataURL("image/jpeg", DEFAULT_QUALITY);
}
