/**
 * Server-side PDF metadata probe. Used by the unified upload route
 * when an attachment's fileType is `pdf`, and by the path-reorg
 * script during the unified-attachments migration.
 *
 * Backed by pdf-lib (pure JS, no native deps, no browser globals).
 * pdfjs-dist was tried first but evaluates `new DOMMatrix()` at
 * module scope as part of its rendering code, which throws in Node
 * without a canvas polyfill — v2.68.2 incident. pdf-lib is a
 * document-model library with no rendering path, so it loads cleanly
 * on any Node runtime and gives us the metadata fields we actually
 * need (pageCount, title, author). Future report generation will use
 * the same library from its write side.
 *
 * Client-side PDF viewing stays on pdfjs-dist (via react-pdf) — the
 * browser has DOMMatrix natively. That's a separate concern from
 * this server-side probe.
 *
 * Returns the fields that map onto `PdfMetadata` per
 * docs/platform/attachments.md "Metadata by kind". XMP geotag
 * extraction is not yet wired — pdf-lib surfaces raw catalog entries
 * but not XMP directly. latitude/longitude come back null today; the
 * columns exist for future enrichment.
 */

import { PDFDocument } from "pdf-lib";

export interface PdfMetadataResult {
  pageCount: number;
  title: string | null;
  author: string | null;
  latitude: number | null;
  longitude: number | null;
}

function orNull(value: string | undefined): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export async function extractPdfMetadata(buf: Buffer): Promise<PdfMetadataResult> {
  // `updateMetadata: false` keeps load cheap — we don't mutate the
  // document, just read its catalog. `ignoreEncryption: true` lets us
  // still read metadata from encrypted PDFs (page count + info dict
  // are typically readable without the decryption key).
  const doc = await PDFDocument.load(buf, { updateMetadata: false, ignoreEncryption: true });
  return {
    pageCount: doc.getPageCount(),
    title: orNull(doc.getTitle()),
    author: orNull(doc.getAuthor()),
    latitude: null,
    longitude: null,
  };
}
