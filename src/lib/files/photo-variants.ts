/**
 * Shared photo-variant generation.
 *
 * The upload pipeline (save-image-upload.ts) and the regen CLI
 * (scripts/generate-images.ts) both call this so the
 * EXIF-rotation rule, size thresholds, and JPEG quality stay
 * single-sourced. Drift between the two would mean
 * newly-uploaded photos and regenerated photos could render
 * differently.
 */

import sharp from "sharp";

/** Longest-edge size of the optimized variant (full-view default). */
export const OPT_MAX_PX = 3072;
/** Longest-edge size of the thumbnail variant (grid + badges). */
export const THUMB_MAX_PX = 256;

const OPT_QUALITY = 90;
const THUMB_QUALITY = 70;

export interface PhotoVariantBuffers {
  opt: Buffer;
  thumb: Buffer;
}

/**
 * Produce optimized + thumbnail JPEG buffers from an image source
 * buffer. `sharp().rotate()` applies the EXIF Orientation to the
 * pixel data and strips the tag, so the returned variants are
 * upright with no further EXIF dependency — same "what the operator
 * intended to view" result across the upload and regen paths.
 */
export async function buildPhotoVariants(source: Buffer): Promise<PhotoVariantBuffers> {
  const img = sharp(source).rotate();
  const [opt, thumb] = await Promise.all([
    img
      .clone()
      .resize({
        width: OPT_MAX_PX,
        height: OPT_MAX_PX,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: OPT_QUALITY })
      .toBuffer(),
    img
      .clone()
      .resize({
        width: THUMB_MAX_PX,
        height: THUMB_MAX_PX,
        fit: "inside",
        withoutEnlargement: true,
      })
      .jpeg({ quality: THUMB_QUALITY })
      .toBuffer(),
  ]);
  return { opt, thumb };
}
