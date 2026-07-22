/**
 * Per-HTTP-request context for audit events — the read side of the
 * middleware-sets-headers pattern.
 *
 * The middleware in `src/proxy.ts` stamps every inbound request
 * with an `x-request-id` header (TypeID `req_01h...`). This module's
 * `getRequestContext()` reads that header — plus `x-forwarded-for`
 * for the originating IP and `user-agent` for the client UA — and
 * returns the structured context every audit `Event` row needs.
 *
 * Request-scope only. The `RequestContext` type modelled here has a
 * non-null `requestId` and is what `getRequestContext()` returns
 * inside a Next.js request (route handlers, Server Components, server
 * actions). System jobs (CLI subcommands, background workers) have
 * no request — they should use `systemContext()` from
 * `record-event.ts`, which returns an `EventRequestContext` bundle
 * with all-null request fields (and is what `recordEvent` actually
 * accepts).
 */

import { isIP } from "node:net";
import { headers } from "next/headers";

export interface RequestContext {
  /**
   * TypeID-prefixed request correlation id (`req_01h...`). Always
   * non-null here because the middleware guarantees the header for
   * every request scope. System-actor audit emissions don't construct
   * a `RequestContext` at all — they use `systemContext()` from
   * `record-event.ts`, which produces an `EventRequestContext` with
   * `requestId: null`.
   */
  requestId: string;

  /**
   * Originating client IP, extracted from `x-forwarded-for` (first
   * hop — Apache is the proxy in front of pipetree, per CLAUDE.md
   * "Apache reverse proxy"). Null when the header is absent (direct
   * loopback hits during local dev, health checks).
   */
  ip: string | null;

  /**
   * Client `User-Agent` string. Null when the client didn't send one.
   */
  userAgent: string | null;
}

const REQUEST_ID_HEADER = "x-request-id";

/**
 * Read the per-request audit context. Throws via `headers()` if
 * called outside a request scope — the contract is "use only from
 * request-bound code." System-job callsites should use
 * `systemContext()` from `record-event.ts` (returns the all-null
 * `EventRequestContext` shape that `recordEvent` accepts) instead
 * of calling this.
 *
 * The function is async because Next.js 15+ made `headers()` async.
 */
export async function getRequestContext(): Promise<RequestContext> {
  return requestContextFromHeaders(await headers());
}

/**
 * Same read, but from an explicit `Headers` instead of the ambient
 * `next/headers` scope. The proxy stamps `x-request-id` (and forwards
 * the IP / UA) onto the request itself, so a route handler that holds
 * its `Request` has every value this needs — no request-scoped global
 * required. This is the seam that lets API handlers be unit-tested in
 * process: the handler passes `request.headers` (via `currentContext`'s
 * optional `request` arg) and a constructed `Request` carrying a
 * simulated `x-request-id` exercises the real audit path with no mocks.
 */
export function requestContextFromHeaders(h: Headers): RequestContext {
  // The proxy guarantees `x-request-id` for every request that
  // matches its matcher. Falling back to empty-string would surface
  // a missing-proxy case as a noisy data quality issue in the audit
  // log; we throw instead because the misconfiguration is the bug
  // and a silent fallback would hide it.
  const requestId = h.get(REQUEST_ID_HEADER);
  if (!requestId) {
    throw new Error(
      "requestContextFromHeaders: x-request-id header missing. Either the request bypassed src/proxy.ts (check its matcher), or this code is running outside a request scope (CLI subcommand, background worker) — those callsites should use `systemContext()` from record-event.ts (returns an EventRequestContext with all-null request fields) instead.",
    );
  }
  return {
    requestId,
    ip: extractClientIp(h),
    userAgent: h.get("user-agent"),
  };
}

/**
 * Pull the originating client IP from the proxy headers Apache sets
 * in front of pipetree. The first entry in `x-forwarded-for` is the
 * client's address; subsequent entries are intermediate proxies.
 *
 * Falls back to `x-real-ip` (some setups prefer this) and then to
 * null. We intentionally don't read the raw socket address (Next.js
 * doesn't expose it cleanly anyway) — the trust boundary is "what
 * Apache forwarded," not "what the request came from."
 *
 * Headers are arbitrary strings; a malformed value would cause the
 * `Event.ip INET` cast to throw at insert time and roll back the
 * surrounding business transaction. Validate via `node:net`'s
 * `isIP()` and coerce invalid values to null so audit recording
 * never blocks the business write.
 */
function extractClientIp(h: Headers): string | null {
  const forwardedFor = h.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first && isIP(first)) return first;
  }
  const realIp = h.get("x-real-ip")?.trim();
  if (realIp && isIP(realIp)) return realIp;
  return null;
}
