/**
 * Photo capture metadata — shared parsing for the two upload routes.
 *
 * The client sends capture-time metadata as additional FormData
 * fields alongside the photo blob. See
 * docs/entry/photo-capture.md "Capture metadata" for the contract.
 *
 * Each field is validated independently — denial of one signal (e.g.
 * GPS permission) doesn't reject the upload, it just lands as null.
 * Two fields are required-on-the-wire: `capturedAt` (always sendable
 * by the client, falling back to `Date.now()` if no other source) and
 * `captureSource` (the chain-of-custody marker).
 */

import { CaptureSource } from "@/lib/enum-metadata";

export interface PhotoCaptureMetadata {
  latitude: number | null;
  longitude: number | null;
  gpsAccuracy: number | null;
  heading: number | null;
  headingAccuracy: number | null;
  pitch: number | null;
  orientation: string | null;
  capturedAt: Date;
  captureSource: CaptureSource;
}

export class PhotoMetadataError extends Error {}

const VALID_ORIENTATIONS = new Set([
  "portrait-primary",
  "portrait-secondary",
  "landscape-primary",
  "landscape-secondary",
]);

const VALID_CAPTURE_SOURCES = new Set<string>(Object.values(CaptureSource));

function asString(raw: FormDataEntryValue | null): string | null {
  if (raw === null) return null;
  if (typeof raw !== "string") return null; // a File value is never valid for a metadata field
  return raw;
}

function parseOptionalFloat(raw: FormDataEntryValue | null, field: string): number | null {
  const s = asString(raw);
  if (s === null || s === "") return null;
  const n = Number(s);
  if (!Number.isFinite(n)) {
    throw new PhotoMetadataError(`${field} must be a finite number`);
  }
  return n;
}

function parseLatitude(raw: FormDataEntryValue | null): number | null {
  const n = parseOptionalFloat(raw, "latitude");
  if (n !== null && (n < -90 || n > 90)) {
    throw new PhotoMetadataError("latitude must be between -90 and 90");
  }
  return n;
}

function parseLongitude(raw: FormDataEntryValue | null): number | null {
  const n = parseOptionalFloat(raw, "longitude");
  if (n !== null && (n < -180 || n > 180)) {
    throw new PhotoMetadataError("longitude must be between -180 and 180");
  }
  return n;
}

function parseGpsAccuracy(raw: FormDataEntryValue | null): number | null {
  const n = parseOptionalFloat(raw, "gpsAccuracy");
  if (n !== null && n < 0) {
    throw new PhotoMetadataError("gpsAccuracy must be >= 0");
  }
  return n;
}

function parseHeading(raw: FormDataEntryValue | null): number | null {
  const n = parseOptionalFloat(raw, "heading");
  if (n !== null && (n < 0 || n >= 360)) {
    throw new PhotoMetadataError("heading must be in [0, 360)");
  }
  return n;
}

function parseHeadingAccuracy(raw: FormDataEntryValue | null): number | null {
  const n = parseOptionalFloat(raw, "headingAccuracy");
  if (n !== null && n < 0) {
    throw new PhotoMetadataError("headingAccuracy must be >= 0");
  }
  return n;
}

function parsePitch(raw: FormDataEntryValue | null): number | null {
  const n = parseOptionalFloat(raw, "pitch");
  if (n !== null && (n < -90 || n > 90)) {
    throw new PhotoMetadataError("pitch must be in [-90, 90]");
  }
  return n;
}

function parseOrientation(raw: FormDataEntryValue | null): string | null {
  const s = asString(raw);
  if (s === null || s === "") return null;
  if (!VALID_ORIENTATIONS.has(s)) {
    throw new PhotoMetadataError(
      `orientation must be one of ${[...VALID_ORIENTATIONS].join(", ")}`,
    );
  }
  return s;
}

function parseCapturedAt(raw: FormDataEntryValue | null): Date {
  const s = asString(raw);
  if (s === null || s === "") {
    throw new PhotoMetadataError("capturedAt is required");
  }
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) {
    throw new PhotoMetadataError("capturedAt must be a valid ISO 8601 timestamp");
  }
  return d;
}

function parseCaptureSource(raw: FormDataEntryValue | null): CaptureSource {
  const s = asString(raw);
  if (s === null || s === "") {
    throw new PhotoMetadataError("captureSource is required");
  }
  if (!VALID_CAPTURE_SOURCES.has(s)) {
    throw new PhotoMetadataError(
      `captureSource must be one of ${[...VALID_CAPTURE_SOURCES].join(", ")}`,
    );
  }
  return s as CaptureSource;
}

/**
 * Parse the capture-metadata fields from a FormData payload. Throws
 * `PhotoMetadataError` on the first invalid field — the route should
 * surface that as a 400 with the message.
 */
export function parsePhotoMetadata(form: FormData): PhotoCaptureMetadata {
  return {
    latitude: parseLatitude(form.get("latitude")),
    longitude: parseLongitude(form.get("longitude")),
    gpsAccuracy: parseGpsAccuracy(form.get("gpsAccuracy")),
    heading: parseHeading(form.get("heading")),
    headingAccuracy: parseHeadingAccuracy(form.get("headingAccuracy")),
    pitch: parsePitch(form.get("pitch")),
    orientation: parseOrientation(form.get("orientation")),
    capturedAt: parseCapturedAt(form.get("capturedAt")),
    captureSource: parseCaptureSource(form.get("captureSource")),
  };
}
