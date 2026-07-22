/**
 * Client-side capture-metadata collector.
 *
 * Called by the photo upload flow at the moment a file is selected.
 * Returns a `Record<string, string>` ready to append to the FormData
 * payload. See docs/entry/photo-capture.md "Capture metadata" for the
 * contract and field semantics.
 *
 * Sources by photo origin:
 *
 *   Live camera capture (`source === CaptureSource.camera`):
 *     - lat/lng/accuracy/heading/headingAccuracy → Geolocation API
 *     - heading (stationary) + pitch → DeviceOrientation API
 *     - orientation → Screen Orientation API
 *     - capturedAt → Date.now() (file landed just now)
 *
 *   Library import (`source === CaptureSource.library`):
 *     - lat/lng/orientation/capturedAt → EXIF (preferred — original
 *       capture conditions, not re-collection at upload time)
 *     - lat/lng/heading → Geolocation fallback when EXIF lacks GPS
 *     - capturedAt fallback → file.lastModified
 *
 * Permission failure modes are handled in-place: each signal is
 * collected independently and never blocks the upload. Missing
 * permissions or unsupported APIs land as absent FormData fields,
 * which the server interprets as `null` columns.
 *
 * Permission prompts (DeviceOrientation on iOS, Geolocation) are
 * owned by src/lib/permissions/permissions.ts — this file only
 * *reads* from the shared cache. The editor's outer camera pill
 * primes both permissions before any upload path runs.
 */

import exifr from "exifr";
import * as Sentry from "@sentry/nextjs";
import { getCurrentPosition } from "@/lib/permissions/permissions";

import type { ImageMetadataInput } from "@/lib/uploads/types";
import { CaptureSource } from "@/lib/enum-metadata";
export { CaptureSource };

const DEVICE_ORIENTATION_TIMEOUT_MS = 1500;

// ============================================================================
// Sensor helpers
// ============================================================================

function getScreenOrientation(): string | null {
  if (typeof screen === "undefined" || !screen.orientation) return null;
  return screen.orientation.type;
}

interface DeviceOrientationReading {
  heading: number | null;
  headingAccuracy: number | null;
  pitch: number | null;
}

interface DeviceOrientationEventExtra extends DeviceOrientationEvent {
  webkitCompassHeading?: number;
  webkitCompassAccuracy?: number;
}

/**
 * Listen briefly for a DeviceOrientation reading. Returns null if the
 * device doesn't support the API or no reading arrives in time.
 *
 * Heading source:
 *   - iOS: `webkitCompassHeading` (degrees clockwise from true N)
 *   - Android (absolute): `360 - event.alpha` (alpha is CCW from N)
 *   - Other: null (relative-only readings can't be used as compass)
 *
 * Pitch source: `event.beta` — rotation around x-axis. In portrait,
 * 0 = phone vertical (camera horizontal), positive = top tilted away
 * (camera looking up), negative = top tilted toward user (camera
 * looking down). Mapped 1:1 to `pitch`.
 */
function getDeviceOrientation(): Promise<DeviceOrientationReading | null> {
  if (typeof window === "undefined" || typeof DeviceOrientationEvent === "undefined") {
    return Promise.resolve(null);
  }
  // If orientation permission was denied, no events fire — the 1500ms
  // timeout resolves null. Not worth probing the shared module's state
  // for a non-terminating early-return shortcut.
  return new Promise((resolve) => {
    let resolved = false;
    const finish = (reading: DeviceOrientationReading | null) => {
      if (resolved) return;
      resolved = true;
      window.removeEventListener("deviceorientationabsolute", absHandler);
      window.removeEventListener("deviceorientation", relHandler);
      clearTimeout(timer);
      resolve(reading);
    };

    const fromEvent = (e: DeviceOrientationEventExtra, isAbsolute: boolean) => {
      let heading: number | null = null;
      let headingAccuracy: number | null = null;
      if (e.webkitCompassHeading != null && Number.isFinite(e.webkitCompassHeading)) {
        // iOS uses `webkitCompassAccuracy < 0` as a sentinel for
        // "compass uncalibrated / no lock" (per Apple's docs). The
        // heading value in that state is also unreliable, so treat
        // negative accuracy as "no reading at all" — drop both.
        // Prior behavior passed `-1` straight through and the server's
        // `headingAccuracy must be >= 0` validator rejected the whole
        // photo upload.
        const acc = e.webkitCompassAccuracy;
        if (acc != null && Number.isFinite(acc) && acc >= 0) {
          heading = e.webkitCompassHeading;
          headingAccuracy = acc;
        }
      } else if (isAbsolute && e.alpha != null && Number.isFinite(e.alpha)) {
        heading = (360 - e.alpha) % 360;
      }
      const pitch = e.beta != null && Number.isFinite(e.beta) ? e.beta : null;
      // Don't bother resolving if we got nothing useful.
      if (heading == null && pitch == null) return;
      finish({ heading, headingAccuracy, pitch });
    };

    const absHandler = (e: Event) => fromEvent(e as DeviceOrientationEventExtra, true);
    const relHandler = (e: Event) => {
      const ev = e as DeviceOrientationEventExtra;
      // For relative events, alpha is meaningless as compass — only
      // accept if iOS gave us webkitCompassHeading. Pitch is still ok.
      fromEvent(ev, false);
    };

    window.addEventListener("deviceorientationabsolute", absHandler, { once: false });
    window.addEventListener("deviceorientation", relHandler, { once: false });

    const timer = setTimeout(() => finish(null), DEVICE_ORIENTATION_TIMEOUT_MS);
  });
}

// ============================================================================
// EXIF parsing (library imports)
// ============================================================================

interface ExifMetadata {
  latitude?: number;
  longitude?: number;
  capturedAt?: Date;
  /** EXIF Orientation (1-8) — image-rotation, NOT screen orientation. */
  exifOrientation?: number;
}

interface ExifrResult {
  latitude?: number;
  longitude?: number;
  DateTimeOriginal?: Date | string;
  CreateDate?: Date | string;
  ModifyDate?: Date | string;
  Orientation?: number;
}

async function readExifMetadata(file: File): Promise<ExifMetadata | null> {
  try {
    const data = (await exifr.parse(file, {
      gps: true,
      pick: ["DateTimeOriginal", "CreateDate", "ModifyDate", "Orientation"],
    })) as ExifrResult | undefined;
    if (!data) return null;
    const out: ExifMetadata = {};
    if (typeof data.latitude === "number" && typeof data.longitude === "number") {
      out.latitude = data.latitude;
      out.longitude = data.longitude;
    }
    const ts = data.DateTimeOriginal ?? data.CreateDate ?? data.ModifyDate;
    if (ts instanceof Date && !Number.isNaN(ts.getTime())) {
      out.capturedAt = ts;
    }
    if (typeof data.Orientation === "number") {
      out.exifOrientation = data.Orientation;
    }
    return out;
  } catch (err) {
    // Capture so we know the rate of EXIF parse failures vs fully-
    // legitimate "no EXIF on this file" cases. A consistent 30%+ rate
    // would point at exifr struggling with a specific phone model's
    // metadata format, not a one-off corrupt file. Silent return null
    // to keep upload flowing — capture metadata is best-effort.
    Sentry.captureMessage("photo_capture.exif_parse_failed", {
      level: "warning",
      tags: { area: "photo-capture", stage: "exif-parse" },
      extra: {
        fileName: file.name,
        fileSize: file.size,
        fileType: file.type,
        error: err instanceof Error ? err.message : String(err),
      },
    });
    return null;
  }
}

// ============================================================================
// Top-level collector
// ============================================================================

/**
 * Returns the typed shape that rides along the resumable-upload init
 * payload (and lands in the ImageMetadata sidecar at complete time).
 * See docs/entry/photo-capture.md "Capture metadata" for field rules.
 */
export async function collectCaptureMetadata(
  source: CaptureSource,
  file: File,
): Promise<ImageMetadataInput> {
  // Run independent signals in parallel. Geolocation is routed
  // through the shared permissions module — a cache hit (primed by
  // the outer camera pill) returns instantly.
  const [geolocation, orientationReading, exif] = await Promise.all([
    getCurrentPosition(),
    source === CaptureSource.camera ? getDeviceOrientation() : Promise.resolve(null),
    source === CaptureSource.library ? readExifMetadata(file) : Promise.resolve(null),
  ]);

  // capturedAt: prefer EXIF DateTimeOriginal (when the photo was
  // actually taken), then file.lastModified for library imports, else
  // the upload moment for live camera.
  let capturedAt: Date;
  if (exif?.capturedAt) {
    capturedAt = exif.capturedAt;
  } else if (source === CaptureSource.library && file.lastModified) {
    capturedAt = new Date(file.lastModified);
  } else {
    capturedAt = new Date();
  }

  // Screen orientation — only meaningful for live capture (the
  // orientation of the device at the moment it shot the photo). For
  // library imports the EXIF orientation describes the image's
  // rotation, which is a different concept and not what this column
  // represents — leave null.
  let orientation: string | null = null;
  if (source === CaptureSource.camera) {
    const screenOrient = getScreenOrientation();
    if (screenOrient !== null) orientation = screenOrient;
  }

  // GPS: prefer EXIF (original capture location), fall back to
  // current geolocation. EXIF is more accurate for library imports
  // because the photo was taken there, not here.
  let latitude: number | null = null;
  let longitude: number | null = null;
  let gpsAccuracy: number | null = null;
  if (exif?.latitude != null && exif.longitude != null) {
    latitude = exif.latitude;
    longitude = exif.longitude;
    // EXIF doesn't carry GPS accuracy in the standard tags we read.
  } else if (geolocation) {
    latitude = geolocation.coords.latitude;
    longitude = geolocation.coords.longitude;
    // W3C Geolocation spec says `accuracy` is non-negative, but Safari
    // on older iOS has been known to surface negatives or NaN under
    // spotty reception. Server rejects `gpsAccuracy < 0`; filter to
    // match, matching the same pattern applied to headingAccuracy.
    if (
      geolocation.coords.accuracy != null &&
      Number.isFinite(geolocation.coords.accuracy) &&
      geolocation.coords.accuracy >= 0
    ) {
      gpsAccuracy = geolocation.coords.accuracy;
    }
  }

  // Heading: prefer DeviceOrientation compass for stationary captures,
  // fall back to Geolocation heading (motion-derived).
  let heading: number | null = null;
  let headingAccuracy: number | null = null;
  if (orientationReading?.heading != null) {
    heading = orientationReading.heading;
    if (orientationReading.headingAccuracy != null) {
      headingAccuracy = orientationReading.headingAccuracy;
    }
  } else if (geolocation?.coords.heading != null && !Number.isNaN(geolocation.coords.heading)) {
    heading = geolocation.coords.heading;
    // GeolocationCoordinates doesn't expose headingAccuracy in the
    // standard Web API spec — only DeviceOrientation gives us that.
  }

  const pitch = orientationReading?.pitch ?? null;

  return {
    capturedAt: capturedAt.toISOString(),
    captureSource: source,
    latitude,
    longitude,
    gpsAccuracy,
    heading,
    headingAccuracy,
    pitch,
    orientation,
  };
}
