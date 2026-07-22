/**
 * Session device binding.
 *
 * Every authenticated session row carries a SHA-256 hex digest of a
 * client-held device cookie. On every request, the cookie presented
 * alongside the session token must hash to the same digest — mismatch
 * deletes the session and forces re-login.
 *
 * Spec: docs/platform/auth.md § "Device binding" (threat model + cookie
 * lifecycle + which session events clear the binding).
 *
 * Shape:
 *   - Device cookie: 32 random bytes (64 hex chars), stored under the
 *     same prefix better-auth uses for its own cookies (`__Secure-` in
 *     HTTPS, no prefix in dev HTTP). HttpOnly, SameSite=Lax, Path=/,
 *     1-year max-age. Not chunked, never signed — the value itself is
 *     the secret.
 *   - Fingerprint: hex(SHA-256(deviceCookieValue)). Deterministic,
 *     stored per-session so one stolen session cookie can't masquerade
 *     as a different device.
 *
 * What it defends against: stolen session cookie replayed from a
 * device that doesn't hold the matching device cookie (backup
 * exfiltration, XSS-grabbing one cookie, an unattended laptop left
 * open). What it doesn't defend: full device compromise where the
 * attacker exfiltrates BOTH cookies.
 *
 * Multi-device is first-class. Each device's login creates its own
 * device cookie + session row + fingerprint — they're independent and
 * there's no cap on concurrent sessions per user.
 */

import { hash, randomBytes, timingSafeEqual } from "node:crypto";

// Mirrors better-auth's own `isProduction` check — NODE_ENV === "production".
// Kept inline because @better-auth/core/env is nested under better-auth's
// own node_modules and not re-exported on the public subpath.
const isProduction = process.env.NODE_ENV === "production";

/**
 * Raw cookie name. The runtime prefix (`__Secure-` in prod, nothing in
 * dev) is applied by the helpers below, so callers never hand-build
 * the full name.
 */
const RAW_DEVICE_COOKIE = "device";

/** 32 bytes → 64 hex chars. Same key space as the SHA-256 digest. */
const DEVICE_ID_BYTES = 32;

/** One year. The device identity tracks the device, not the session. */
const DEVICE_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/**
 * Full device cookie name resolved against the current runtime.
 * `__Secure-device` when better-auth's isProduction flag is on (which
 * mirrors its own `__Secure-better-auth.session_token` behavior),
 * plain `device` otherwise. Keeping these aligned means both cookies
 * show up or disappear together as the app is moved between HTTPS
 * and HTTP environments.
 */
export const DEVICE_COOKIE_NAME = isProduction
  ? `__Secure-${RAW_DEVICE_COOKIE}`
  : RAW_DEVICE_COOKIE;

/**
 * Attributes for the Set-Cookie header when we mint a fresh device
 * cookie. `Secure` is only applied in production — setting it on
 * localhost HTTP works in modern browsers' secure-context exception
 * but breaks older ones and several CI test runners, so we mirror
 * better-auth's pattern of dropping it in dev.
 */
export const DEVICE_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: isProduction,
  maxAge: DEVICE_COOKIE_MAX_AGE_SECONDS,
};

/** Generate a fresh device identifier. Caller is responsible for delivering it to the client via Set-Cookie. */
export function generateDeviceId(): string {
  return randomBytes(DEVICE_ID_BYTES).toString("hex");
}

/**
 * Hash a device identifier into the form stored on the session row.
 * Deterministic so the same cookie always produces the same
 * fingerprint — that's what lets verification work at all.
 */
export function hashDeviceId(deviceId: string): string {
  return hash("sha256", deviceId, "hex");
}

/**
 * Parse a device cookie value out of a raw Cookie header.
 * Returns the value (never URL-decoded — the cookie holds hex only)
 * or null if the header is missing or doesn't contain our cookie.
 *
 * Intentionally hand-parsed instead of using a full cookie library:
 * we only need one name and the cookie format for our value is pure
 * ASCII hex, so the cost of pulling in a parser dependency just to
 * read one cookie isn't worth it.
 */
export function readDeviceCookie(cookieHeader: string | null | undefined): string | null {
  if (!cookieHeader) return null;
  const needle = `${DEVICE_COOKIE_NAME}=`;
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (trimmed.startsWith(needle)) {
      return trimmed.slice(needle.length) || null;
    }
  }
  return null;
}

/**
 * Check that the device cookie on the incoming request hashes to the
 * fingerprint stored on the session row. Returns true if the binding
 * holds, false otherwise. A null `storedFingerprint` is treated as
 * invalid — it means the session was created before the binding was
 * deployed and must be re-established via a fresh login.
 */
export function checkDeviceBinding(
  storedFingerprint: string | null | undefined,
  cookieHeader: string | null | undefined,
): boolean {
  if (!storedFingerprint) return false;
  const deviceId = readDeviceCookie(cookieHeader);
  if (!deviceId) return false;
  const computed = hashDeviceId(deviceId);
  if (computed.length !== storedFingerprint.length) return false;
  return timingSafeEqual(Buffer.from(computed, "hex"), Buffer.from(storedFingerprint, "hex"));
}
