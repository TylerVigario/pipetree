/**
 * Dual authentication for API routes — `getApiContext(request)` returns
 * `{ source: "session" | "service_token", userId, role, tokenId }`
 * (`tokenId` is `number | null` — set for service tokens, null for
 * sessions) so
 * route handlers handle both auth modes with one call.
 *
 * Web sessions are scoped to the logged-in user (better-auth cookie +
 * device binding). Service tokens are system-level — the caller
 * specifies the target operator in the request payload.
 *
 * Specs:
 *   - docs/platform/auth.md § "Session strategy" (cookie + device binding)
 *   - docs/platform/auth.md § "Service tokens" (machine identity, scopes,
 *     PM-action lockout)
 *   - docs/platform/service-tokens.md (companion spec on the token
 *     issuance + revocation surface)
 */

// Default import (not `import *`) because this module is reached from
// server.ts's WS upgrade handler under tsx (npm run dev), where Node's
// native ESM loader leaves `import *` of a CJS package missing most
// exports. The default form works in both tsx and Next's webpack/
// Turbopack runtime. See server.ts for the full rationale.
import Sentry from "@sentry/nextjs";
import { UserRole } from "@/lib/enum-metadata";
import { verifyPassword } from "@/lib/auth/password";
import { auth } from "@/lib/auth/server";
import { checkDeviceBinding } from "@/lib/auth/device-binding";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { RATE_LIMIT_API_SESSION_PER_MIN, RATE_LIMIT_API_TOKEN_PER_MIN } from "@/lib/auth/limits";
import prisma from "@/lib/db";

export interface ApiContext {
  /** User ID (always set for sessions, not set for service tokens) */
  userId: number | null;
  /** User role (from session) or "service" for service tokens */
  role: string;
  /** Auth source */
  source: "session" | "service_token";
  /** Service token ID (only set for service tokens) */
  tokenId: number | null;
}

const TOKEN_PREFIX = "vst_";

/**
 * Authenticate an API request via service token or web session.
 * Returns null if neither auth method succeeds.
 *
 * Accepts a plain `Request` (which `NextRequest` extends) so the
 * function is callable from any fetch-API caller. All current
 * callers are Next route handlers passing `NextRequest`; the wider
 * type is preserved so future non-route callers (background jobs,
 * worker threads) don't need an adapter.
 */
export async function getApiContext(request: Request): Promise<ApiContext | null> {
  // Check for service token first (Authorization: Bearer vst_...)
  const authHeader = request.headers.get("authorization");

  if (authHeader?.startsWith("Bearer " + TOKEN_PREFIX)) {
    const rawToken = authHeader.slice(7); // Remove "Bearer "
    const prefix = rawToken.slice(0, 12); // "vst_" + 8 chars

    // Find active token by prefix
    const token = await prisma.serviceToken.findFirst({
      where: {
        keyPrefix: prefix,
        active: true,
      },
    });

    if (!token) return null;

    // Check expiry
    if (token.expiresAt && token.expiresAt < new Date()) return null;

    // Verify hash
    const valid = await verifyPassword(rawToken, token.keyHash);
    if (!valid) return null;

    // Update last used (fire and forget — but log failures)
    prisma.serviceToken
      .update({
        where: { id: token.id },
        data: { lastUsedAt: new Date() },
      })
      .catch((err) => {
        console.error(`[ServiceToken] Failed to update lastUsedAt for token ${token.id}:`, err);
      });

    // Per-token rate limit (default 100/min, RATE_LIMIT_API_TOKEN_PER_MIN).
    const tokenRl = checkRateLimit(`api-token:${token.id}`, RATE_LIMIT_API_TOKEN_PER_MIN, 60);
    if (!tokenRl.allowed) return null;

    // Tag Sentry events with the service token id. Scope is
    // request-isolated via Next's AsyncLocalStorage, so cross-request
    // bleed isn't a concern. No setUser — service tokens aren't users.
    Sentry.setTag("auth.source", "service_token");
    Sentry.setTag("auth.tokenId", String(token.id));

    return {
      userId: null,
      role: "service",
      source: "service_token",
      tokenId: token.id,
    };
  }

  // Fall back to web session (better-auth)
  const session = await auth.api.getSession({ headers: request.headers });

  if (!session?.user) return null;

  // Device binding — same check the proxy runs, duplicated here because
  // API routes bypass the proxy session gate (they own their own auth).
  // A request that smuggled a stolen session cookie past the proxy (e.g.
  // hit /api/* directly) still needs to be rejected at this layer.
  const fingerprint = (session.session as { deviceFingerprint?: string | null }).deviceFingerprint;
  if (!checkDeviceBinding(fingerprint, request.headers.get("cookie"))) {
    await prisma.session.delete({ where: { token: session.session.token } }).catch(() => {});
    return null;
  }

  const userId = Number(session.user.id);
  if (!Number.isFinite(userId)) return null;

  // Lookup active status + role from the User row. Role is now a scalar
  // string column (admin | manager | operator) managed by better-auth's
  // admin plugin — no lookup-table join required.
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true, active: true },
  });

  if (!user || !user.active) return null;

  // Per-session rate limit (default 300/min, RATE_LIMIT_API_SESSION_PER_MIN).
  const sessionRl = checkRateLimit(`api-session:${user.id}`, RATE_LIMIT_API_SESSION_PER_MIN, 60);
  if (!sessionRl.allowed) return null;

  // Identify the user on Sentry's request scope so events captured
  // during this request carry the operator id + role. Internal id
  // only — no email, no name, no PII. Scope is per-request via
  // Next's AsyncLocalStorage.
  Sentry.setUser({ id: String(user.id) });
  Sentry.setTag("auth.source", "session");
  Sentry.setTag("auth.role", user.role);

  return {
    userId: user.id,
    role: user.role,
    source: "session",
    tokenId: null,
  };
}

/**
 * Resolve an operator by initials. Used by service tokens to target a specific user.
 * Returns the user ID or null if not found.
 */
export async function resolveOperatorByInitials(initials: string): Promise<number | null> {
  const user = await prisma.user.findFirst({
    where: {
      initials: initials.toUpperCase(),
      active: true,
      role: { in: [UserRole.admin, UserRole.manager, UserRole.operator] },
    },
    select: { id: true },
  });

  return user?.id ?? null;
}
