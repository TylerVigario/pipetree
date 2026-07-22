/**
 * Simple in-memory per-IP rate limiter for public endpoints that
 * don't go through better-auth's built-in limiter (invite-accept,
 * password-reset-accept). Sliding window, single-process only.
 *
 * Not a substitute for a real rate limiter at scale — if the app
 * ever runs multiple processes, move to Redis or Upstash. For a
 * single-process internal tool this is sufficient.
 *
 * Specs:
 *   - docs/platform/auth.md § "API rate limiting" (the limiter shape
 *     and which public endpoints sit behind it)
 *   - docs/platform/auth.md § "Login rate limiting" (better-auth's
 *     own limiter that handles the sign-in surface — this file does
 *     NOT cover that)
 */

interface Window {
  count: number;
  start: number;
}

const buckets = new Map<string, Window>();

/** Prune expired entries every 1000 checks to avoid memory leak. */
let checkCount = 0;
function maybePrune(windowMs: number) {
  checkCount++;
  if (checkCount < 1000) return;
  checkCount = 0;
  const now = Date.now();
  for (const [key, window] of buckets) {
    if (now - window.start > windowMs * 2) {
      buckets.delete(key);
    }
  }
}

export function checkRateLimit(
  key: string,
  maxRequests: number,
  windowSeconds: number,
): { allowed: boolean; retryAfterSeconds?: number } {
  const windowMs = windowSeconds * 1000;
  const now = Date.now();

  maybePrune(windowMs);

  const existing = buckets.get(key);

  if (!existing || now - existing.start > windowMs) {
    buckets.set(key, { count: 1, start: now });
    return { allowed: true };
  }

  if (existing.count >= maxRequests) {
    const retryAfterSeconds = Math.ceil((existing.start + windowMs - now) / 1000);
    return { allowed: false, retryAfterSeconds };
  }

  existing.count++;
  return { allowed: true };
}
