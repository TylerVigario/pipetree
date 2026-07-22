/**
 * Rasterize the PWA SVG icons into the PNG sizes the manifest references.
 *
 * Sources (committed):
 *   public/icons/icon.svg     — full "mainline" icon (192/384/512/180)
 *   public/icons/favicon.svg  — simplified T-junction (16/32)
 *
 * Outputs (regenerated, also committed) → bundled branding defaults:
 *   public/branding/favicon-16x16.png
 *   public/branding/favicon-32x32.png
 *   public/branding/apple-touch-icon.png   (180x180)
 *   public/branding/icon-192.png
 *   public/branding/icon-384.png
 *   public/branding/icon-512.png
 *
 * The PNGs are the bundled fallback for the `/branding/<file>` route
 * — operator-overridden assets live under BRANDING_DIR (see
 * docs/platform/branding.md). The SVG sources stay in public/icons/
 * as tooling inputs; they're not served at runtime.
 *
 * Run after editing either SVG:
 *   npm run icons
 *
 * Sharp uses librsvg/resvg under the hood, so the SVG is rendered at
 * each target resolution rather than being raster-scaled — strokes
 * stay crisp at every size.
 */

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";

const SOURCES_DIR = resolve(import.meta.dirname, "..", "public", "icons");
const BRANDING_DIR = resolve(import.meta.dirname, "..", "public", "branding");

const targets = [
  { source: "favicon.svg", out: "favicon-16x16.png", size: 16 },
  { source: "favicon.svg", out: "favicon-32x32.png", size: 32 },
  { source: "icon.svg", out: "apple-touch-icon.png", size: 180 },
  { source: "icon.svg", out: "icon-192.png", size: 192 },
  { source: "icon.svg", out: "icon-384.png", size: 384 },
  { source: "icon.svg", out: "icon-512.png", size: 512 },
];

async function main() {
  for (const { source, out, size } of targets) {
    const svg = await readFile(resolve(SOURCES_DIR, source));
    const png = await sharp(svg, { density: 384 })
      .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .png({ compressionLevel: 9, palette: true })
      .toBuffer();
    await writeFile(resolve(BRANDING_DIR, out), png);
    console.log(`  ${out.padEnd(24)} ${size}x${size} (${png.length.toLocaleString()} bytes)`);
  }
  console.log("\nDone. Commit the regenerated PNGs alongside SVG changes.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
