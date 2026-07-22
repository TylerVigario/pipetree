/**
 * Image conversion utilities using libheif-js + sharp.
 * Converts HEIC/HEIF to JPEG for browser compatibility.
 *
 * libheif-js (WASM) decodes HEIC to raw pixels.
 * sharp encodes raw pixels to JPEG.
 */

import libheif from "libheif-js";
import sharp from "sharp";
import { needsHeicConversion, extensionNeedsHeicConversion } from "./file-formats";

// JPEG quality for HEIC conversion (1-100, higher is better)
const JPEG_QUALITY = 95;

/**
 * Decode HEIC image to raw RGBA pixels using libheif-js.
 */
function decodeHeic(
  buffer: Buffer,
): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  return new Promise((resolve, reject) => {
    try {
      const decoder = new libheif.HeifDecoder();
      const data = decoder.decode(buffer);

      if (!data || data.length === 0) {
        reject(new Error("Failed to decode HEIC image"));
        return;
      }

      const image = data[0];
      const width = image.get_width();
      const height = image.get_height();
      const pixelData = new Uint8ClampedArray(width * height * 4);

      image.display(
        { data: pixelData, width, height },
        (displayData: { data: Uint8ClampedArray }) => {
          resolve({ width, height, data: displayData.data });
        },
      );
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

/**
 * Convert a HEIC buffer to JPEG using libheif-js + sharp.
 */
async function convertToJpeg(input: Buffer): Promise<Buffer> {
  // Decode HEIC to raw pixels via libheif-js (WASM)
  const decoded = await decodeHeic(input);

  // Encode raw pixels to JPEG via sharp
  return sharp(Buffer.from(decoded.data.buffer), {
    raw: { width: decoded.width, height: decoded.height, channels: 4 },
  })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();
}

/**
 * Convert HEIC/HEIF images to JPEG for browser compatibility.
 * Returns the original buffer for non-HEIC formats.
 */
export async function convertToJpegIfNeeded(content: Buffer, contentType: string): Promise<Buffer> {
  if (needsHeicConversion(contentType)) {
    console.log("[ImageConvert] Converting HEIC/HEIF to JPEG...");
    return await convertToJpeg(content);
  }
  return content;
}

/**
 * Convert HEIC/HEIF images to JPEG based on file extension.
 * Returns the original buffer for non-HEIC formats.
 */
export async function convertToJpegIfNeededByExt(
  content: Buffer,
  extension: string,
): Promise<Buffer> {
  if (extensionNeedsHeicConversion(extension)) {
    console.log("[ImageConvert] Converting HEIC/HEIF to JPEG...");
    return await convertToJpeg(content);
  }
  return content;
}
