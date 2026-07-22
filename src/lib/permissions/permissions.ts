/**
 * Single owner of the two browser permissions the submission editor
 * touches: DeviceOrientation and Geolocation. Every call site routes
 * through here so prompts fire once per session and the cache is
 * shared — if the operator granted geolocation via the address input,
 * the subsequent photo-capture call is a no-op cache hit.
 *
 * iOS is the reason this exists:
 *
 *   * DeviceOrientation needs an explicit `requestPermission()` call
 *     from a user gesture (iOS 13+), cached to avoid re-prompting.
 *   * Geolocation's `timeout` option is unreliable under
 *     `enableHighAccuracy: true` — a hard outer timeout is needed
 *     or the promise never resolves.
 *   * Parallel permission prompts confuse Safari; sequential works.
 *   * Concurrent callers of geolocation during a pending prompt get
 *     coalesced onto the same promise so we don't re-prompt.
 *
 * Shape:
 *
 *   ensureOrientationPermission()   — prompt if iOS, cache, return bool
 *   getCurrentPosition()            — cached-or-prompt, returns Position
 *   ensureCapturePermissions()      — both, sequential, for a single
 *                                     user-gesture primer moment (the
 *                                     outer camera pill opens here)
 *
 * Call sites can also do their own site-specific gesture and still
 * hit the shared cache — the module is stateful and global.
 */

import { debugLog } from "@/lib/debug-log";

// ============================================================================
// DeviceOrientation
// ============================================================================

interface DeviceOrientationEventiOS {
  requestPermission?: () => Promise<"granted" | "denied">;
}

let orientationState: "granted" | "denied" | "unknown" = "unknown";

/** True when the device requires an explicit permission gesture (iOS 13+). */
export function orientationPromptNeeded(): boolean {
  if (typeof DeviceOrientationEvent === "undefined") return false;
  const ctor = DeviceOrientationEvent as unknown as DeviceOrientationEventiOS;
  return typeof ctor.requestPermission === "function";
}

/**
 * Request DeviceOrientation permission on iOS. No-op + returns true
 * on platforms that don't need the prompt. Caches the result so
 * subsequent callers (photo capture, house-number display) skip the
 * prompt entirely.
 *
 * MUST be called from a user gesture handler on iOS.
 */
export async function ensureOrientationPermission(): Promise<boolean> {
  debugLog("perm", "ensureOrientationPermission state=", orientationState);
  if (!orientationPromptNeeded()) {
    orientationState = "granted";
    return true;
  }
  if (orientationState === "granted") return true;
  if (orientationState === "denied") return false;

  const ctor = DeviceOrientationEvent as unknown as DeviceOrientationEventiOS;
  try {
    debugLog("perm", "ctor.requestPermission() calling");
    const result = await ctor.requestPermission!();
    orientationState = result === "granted" ? "granted" : "denied";
    debugLog("perm", "ctor.requestPermission() resolved result=", result);
    return orientationState === "granted";
  } catch (err) {
    orientationState = "denied";
    debugLog("perm", "ctor.requestPermission() threw err=", err);
    return false;
  }
}

// ============================================================================
// Geolocation
// ============================================================================

const GEOLOCATION_CACHE_MS = 30_000;
const GEOLOCATION_INNER_TIMEOUT_MS = 5_000;
/**
 * Hard outer timeout fights iOS Safari's unreliable `timeout` option
 * — with `enableHighAccuracy: true` it can sit forever after the
 * prompt resolves, never firing the success or error callback. The
 * whole photo-upload pipeline hangs if this ever runs unbounded.
 */
const GEOLOCATION_HARD_TIMEOUT_MS = 7_000;

let cachedPosition: { pos: GeolocationPosition; ts: number } | null = null;
let geolocationDenied = false;
let pendingGeolocationPromise: Promise<GeolocationPosition | null> | null = null;

export function getCachedPosition(): GeolocationPosition | null {
  if (!cachedPosition) return null;
  if (Date.now() - cachedPosition.ts > GEOLOCATION_CACHE_MS) return null;
  return cachedPosition.pos;
}

interface GeolocationOptions {
  /** iOS high-accuracy is slow (~5–7s) but required for photo metadata.
   *  Map-centering / address-suggestion use cases can pass false for a
   *  faster coarse fix. Ignored on cache hit. */
  highAccuracy?: boolean;
}

/**
 * Get a geolocation fix, prompting if needed. Cached within
 * `GEOLOCATION_CACHE_MS` across the whole app. Concurrent callers
 * during a pending prompt are coalesced onto the same promise.
 *
 * Returns null when:
 *   - navigator.geolocation unavailable (SSR / very old browsers)
 *   - permission denied (sticky for the module's lifetime)
 *   - iOS fails to ever fire the callback (hard timeout)
 */
export function getCurrentPosition(
  opts: GeolocationOptions = {},
): Promise<GeolocationPosition | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) {
    debugLog("perm", "geo skipped — no navigator.geolocation");
    return Promise.resolve(null);
  }
  if (geolocationDenied) {
    debugLog("perm", "geo skipped — previously denied");
    return Promise.resolve(null);
  }
  const cached = getCachedPosition();
  if (cached) {
    debugLog("perm", "geo cache hit");
    return Promise.resolve(cached);
  }
  if (pendingGeolocationPromise) {
    debugLog("perm", "geo coalescing onto pending prompt");
    return pendingGeolocationPromise;
  }

  debugLog("perm", "geo getCurrentPosition() calling");
  // The hard timeout exists for iOS, where in some states
  // `getCurrentPosition` never invokes either callback. The inner
  // setTimeout's side-effect (the debug log) is benign on
  // Promise.race, but the timer keeps running until firing —
  // producing a misleading "geo hard timeout fired" log even after
  // the inner call resolved successfully, and leaking one timer
  // per invocation. Cleared in both inner callbacks below.
  let hardTimer: ReturnType<typeof setTimeout> | undefined;
  const inner = new Promise<GeolocationPosition | null>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        if (hardTimer !== undefined) clearTimeout(hardTimer);
        cachedPosition = { pos, ts: Date.now() };
        debugLog("perm", "geo resolved lat=", pos.coords.latitude, "lng=", pos.coords.longitude);
        resolve(pos);
      },
      (err) => {
        if (hardTimer !== undefined) clearTimeout(hardTimer);
        if (err.code === err.PERMISSION_DENIED) geolocationDenied = true;
        debugLog("perm", "geo error code=", err.code, "msg=", err.message);
        resolve(null);
      },
      {
        enableHighAccuracy: opts.highAccuracy ?? true,
        timeout: GEOLOCATION_INNER_TIMEOUT_MS,
        maximumAge: GEOLOCATION_CACHE_MS,
      },
    );
  });
  const fallback = new Promise<null>((resolve) => {
    hardTimer = setTimeout(() => {
      debugLog("perm", "geo hard timeout fired (", GEOLOCATION_HARD_TIMEOUT_MS, "ms)");
      resolve(null);
    }, GEOLOCATION_HARD_TIMEOUT_MS);
  });
  pendingGeolocationPromise = Promise.race([inner, fallback]).finally(() => {
    pendingGeolocationPromise = null;
  });
  return pendingGeolocationPromise;
}

// ============================================================================
// Combined primer
// ============================================================================

/**
 * Fire both permission prompts on a single user gesture. Sequential
 * because iOS doesn't handle parallel permission prompts well.
 *
 * Returns the resolved state so the caller can branch on partial
 * grants if needed — in practice the submission editor fires this
 * and discards the result, relying on the module's cache to serve
 * the per-flow reads later.
 */
export async function ensureCapturePermissions(): Promise<{
  orientation: boolean;
  position: GeolocationPosition | null;
}> {
  const orientation = await ensureOrientationPermission();
  const position = await getCurrentPosition();
  return { orientation, position };
}
