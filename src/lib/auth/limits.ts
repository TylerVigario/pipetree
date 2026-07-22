/**
 * Operator-tunable security knobs read from process.env at module
 * load. All optional; each defaults to the value that was previously
 * hardcoded. Empty / malformed / non-positive values fall back to the
 * default — no crash, no silent change.
 *
 * A retired `.env.example` once advertised some of these
 * (`SESSION_MAX_AGE_DAYS`, `RATE_LIMIT_*`) but the implementation
 * never read them — they were aspirational. This closes the gap for
 * the two non-pepper families (rate limits + session lifetimes);
 * the dual-pepper rotation work is tracked separately because it's
 * a real feature (verify-with-fallback + transparent rehash), not
 * just env tuning.
 *
 * Spec: docs/platform/auth.md § "API rate limiting" + "Mechanics".
 */

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const n = Number.parseInt(trimmed, 10);
  // Reject non-finite, non-positive, AND beyond-safe-integer values.
  // Past MAX_SAFE_INTEGER, arithmetic on session lifetimes
  // (`60 * 60 * 24 * n`) loses precision, and rate-limit count
  // comparisons stop being reliable. A nine-quadrillion req/min
  // limit isn't a legitimate operator choice; treat as misconfig
  // and fall through to the documented default.
  if (!Number.isSafeInteger(n) || n <= 0) return fallback;
  return n;
}

// -- API rate limits --
// Three-tier in-memory limiter per docs/platform/auth.md. Per-IP
// catches broad DoS before auth resolution; per-token + per-session
// scope abuse to the authenticated principal. /api/auth/* is exempt
// (better-auth's built-in limiter covers it).

export const RATE_LIMIT_API_IP_PER_MIN = parsePositiveInt(
  process.env.RATE_LIMIT_API_IP_PER_MIN,
  1000,
);

export const RATE_LIMIT_API_SESSION_PER_MIN = parsePositiveInt(
  process.env.RATE_LIMIT_API_SESSION_PER_MIN,
  300,
);

export const RATE_LIMIT_API_TOKEN_PER_MIN = parsePositiveInt(
  process.env.RATE_LIMIT_API_TOKEN_PER_MIN,
  100,
);

// Tighter scoped limits for invite + password-reset accept routes
// (per-IP, per hour) — public endpoints that brute-force well.

export const RATE_LIMIT_INVITE_ACCEPT_PER_HOUR = parsePositiveInt(
  process.env.RATE_LIMIT_INVITE_ACCEPT_PER_HOUR,
  5,
);

export const RATE_LIMIT_RESET_ACCEPT_PER_HOUR = parsePositiveInt(
  process.env.RATE_LIMIT_RESET_ACCEPT_PER_HOUR,
  5,
);

// -- Session lifetimes --
// Absolute lifetime (expires this far after issue) + slide window
// (any active use within this many hours of expiry extends to a
// fresh expiresIn). Documented in docs/platform/auth.md § Mechanics.

export const SESSION_MAX_AGE_DAYS = parsePositiveInt(process.env.SESSION_MAX_AGE_DAYS, 7);

export const SESSION_UPDATE_AGE_HOURS = parsePositiveInt(process.env.SESSION_UPDATE_AGE_HOURS, 24);
