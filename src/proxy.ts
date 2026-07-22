import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { auth } from "@/lib/auth/server";
import { checkDeviceBinding } from "@/lib/auth/device-binding";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { RATE_LIMIT_API_IP_PER_MIN } from "@/lib/auth/limits";
import prisma from "@/lib/db";
import { newRequestId } from "@/lib/audit/typeid";

const REQUEST_ID_HEADER = "x-request-id";

/**
 * Next.js proxy (formerly `middleware.ts` — Next.js 16 renamed the
 * convention; the function export is `proxy` instead of `middleware`).
 * Three responsibilities:
 *
 * 1. Stamp every inbound request with an `x-request-id` header (TypeID
 *    `req_01h...`) for audit-event correlation. Honours an incoming
 *    `x-request-id` if one is already set — supports distributed-
 *    tracing handoff from a future upstream proxy. The id is mutated
 *    into the inbound request headers (so route handlers see it via
 *    `next/headers`) AND echoed on the response (so clients +
 *    operator devtools can correlate). See `docs/platform/audit.md`
 *    "Rules — request correlation."
 *
 * 2. CSRF origin check on mutating requests. For POST/PUT/PATCH/DELETE,
 *    the Origin (or Referer) header must match the request's own origin.
 *    This is the belt-and-suspenders companion to SameSite=Lax cookies
 *    and covers the case where a cross-site script crafts a request with
 *    an attacker-controlled body against our domain — the browser
 *    attaches our cookie (because Lax allows top-level same-site after
 *    navigation), but the Origin header still reflects the attacker's
 *    page, so this check rejects it. Service-token (bearer-auth)
 *    requests are exempt because they're not cookie-authed and thus
 *    not subject to CSRF. better-auth's own `/api/auth/*` routes run
 *    their own origin check via originCheckMiddleware and we skip them
 *    here to avoid duplicate work.
 *
 * 3. Session gate on protected UI routes. If a user tries to reach a
 *    non-API page without a valid better-auth session, redirect to
 *    /login. API routes under `/api/*` are NOT gated here — each route
 *    calls `getApiContext` itself, which supports both session and
 *    service-token auth and returns JSON 401 on miss (the right
 *    response shape for API callers, unlike a 302 to /login).
 *
 * Next.js 16+ runs proxy in the Node runtime, so we can call
 * better-auth's server API (which touches Prisma) directly.
 */
export async function proxy(request: NextRequest) {
  // (1) Request id — generate or honour, propagate to inbound request
  // headers (visible to route handlers via `next/headers`) AND stamp
  // the response. Single outer stamp at function return for the
  // response side; per-NextResponse.next() call passes the augmented
  // request headers so the route handler sees the same id.
  const incoming = request.headers.get(REQUEST_ID_HEADER);
  const requestId = incoming && incoming.length > 0 ? incoming : newRequestId();
  const inboundHeaders = new Headers(request.headers);
  inboundHeaders.set(REQUEST_ID_HEADER, requestId);

  const passThrough = () => NextResponse.next({ request: { headers: inboundHeaders } });
  const stampResponse = (response: NextResponse): NextResponse => {
    response.headers.set(REQUEST_ID_HEADER, requestId);
    return response;
  };

  const response = await proxyInner(request, passThrough);
  return stampResponse(response);
}

async function proxyInner(
  request: NextRequest,
  passThrough: () => NextResponse,
): Promise<NextResponse> {
  const path = request.nextUrl.pathname;

  // Static files served from public/ (anything with a file extension in
  // the last segment). The image optimizer makes internal fetches for
  // these to process them, so gating them on anything breaks rendering.
  const lastSegment = path.split("/").pop() ?? "";
  if (lastSegment.includes(".")) {
    return passThrough();
  }

  // .well-known probes (Chrome DevTools discovery, security.txt, etc.).
  if (path.startsWith("/.well-known/")) {
    return passThrough();
  }

  // Public unauthenticated routes — operators don't have a session
  // yet, so the CSRF/session-gate checks below would reject
  // legitimate traffic (login form POST would 403 on CSRF unless
  // explicitly allowed; the session gate would redirect /login to
  // /login → infinite loop). These paths used to be excluded from
  // the matcher entirely; they're now included so that the request-
  // id stamping in the outer wrapper still runs (sub-PR 3's
  // `recordEvent` callsites on /login → user.session_created,
  // /invite/[token] → user.created, /reset/[token] →
  // user.password_changed all need a request id available).
  // passThrough() carries the inbound-header mutation, so the
  // x-request-id reaches the route handler.
  if (
    path === "/login" ||
    path === "/forgot" ||
    path.startsWith("/reset/") ||
    path.startsWith("/invite/") ||
    path.startsWith("/share/")
  ) {
    return passThrough();
  }

  // better-auth's own routes — it runs its own origin check and session
  // handling inside its handler. Running ours on top would either
  // double-reject or mask its specific error codes.
  if (path.startsWith("/api/auth/")) {
    return passThrough();
  }

  // Sentry tunnel route. `withSentryConfig({ tunnelRoute: "/monitoring" })`
  // routes browser-side Sentry events same-origin to bypass ad-blockers
  // and CSP `connect-src` constraints. The SDK POSTs envelopes WITHOUT
  // an Origin header (envelope ingestion isn't a browser fetch in the
  // CORS sense) and WITHOUT session cookies (Sentry doesn't pass
  // credentials by default), so:
  //
  //   - The CSRF origin check below would 403 every event ("origin
  //     mismatch") — including anonymous client errors that fire
  //     before login.
  //   - The session gate further down would 307 anything that DID
  //     have an Origin → /login?reason=session_expired, which
  //     drops the event payload entirely.
  //
  // Both reject otherwise-valid Sentry traffic. Skip the proxy
  // entirely; the rewrite to Sentry's ingest endpoint (registered
  // by withSentryConfig in `routes-manifest.json`) is the only thing
  // /monitoring needs to do. Sentry's own envelope authentication
  // (DSN public key in the X-Sentry-Auth header) is what guards the
  // ingest side.
  if (path === "/monitoring" || path.startsWith("/monitoring/")) {
    return passThrough();
  }

  // CSRF: every mutating request outside /api/auth must have an Origin
  // (or Referer fallback) that matches our own origin. Safe methods
  // (GET, HEAD, OPTIONS) and bearer-authed service-token requests are
  // exempt. Runs before auth so unauthenticated CSRF attempts short-
  // circuit without touching the DB.
  if (isMutatingMethod(request.method)) {
    const authHeader = request.headers.get("authorization");
    const isBearerAuth = authHeader?.toLowerCase().startsWith("bearer ") ?? false;
    if (!isBearerAuth && !isSameOrigin(request)) {
      return NextResponse.json({ error: "CSRF: origin mismatch" }, { status: 403 });
    }
  }

  // Per-IP backstop: 1000 requests/min across all /api/* routes.
  // Catches runaway scripts and broad DoS before auth resolution.
  // /api/auth/* is exempt — better-auth's built-in limiter covers it.
  if (path.startsWith("/api/") && !path.startsWith("/api/auth/")) {
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    const rl = checkRateLimit(`api-ip:${ip}`, RATE_LIMIT_API_IP_PER_MIN, 60);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: "Rate limit exceeded" },
        { status: 429, headers: { "Retry-After": String(rl.retryAfterSeconds) } },
      );
    }
  }

  // API routes handle their own auth via getApiContext — no session gate
  // here (would return a redirect to /login, wrong shape for API callers).
  if (path.startsWith("/api/")) {
    return passThrough();
  }

  // Protected UI routes: require a valid session or redirect.
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user) {
    return redirectToLogin(request, "session_expired");
  }

  // Device binding: the session cookie alone is not sufficient — the
  // device cookie set at login time must still be on this client and
  // must hash to the fingerprint stored on the session row. Mismatch
  // means either a cookie replay from another device or a pre-binding
  // legacy session. Either way we kill the row and force re-login.
  // The `session.session.deviceFingerprint` field is populated via
  // `session.additionalFields` in lib/auth/server.ts.
  const fingerprint = (session.session as { deviceFingerprint?: string | null }).deviceFingerprint;
  if (!checkDeviceBinding(fingerprint, request.headers.get("cookie"))) {
    await prisma.session.delete({ where: { token: session.session.token } }).catch(() => {});
    return redirectToLogin(request, "device_mismatch");
  }

  return passThrough();
}

function redirectToLogin(request: NextRequest, reason: string): NextResponse {
  const loginUrl = new URL("/login", request.url);
  loginUrl.searchParams.set("reason", reason);
  loginUrl.searchParams.set("callbackUrl", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.redirect(loginUrl);
}

function isMutatingMethod(method: string): boolean {
  return method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
}

/**
 * Same-origin check: the request's Origin (or Referer fallback) must
 * match the app's public origin. Behind a reverse proxy,
 * request.nextUrl.origin is the internal address, so we use
 * BETTER_AUTH_URL as the canonical origin (same source of truth
 * the email links and better-auth's own CSRF check use). Falls
 * back to the request origin in dev where BETTER_AUTH_URL points
 * at localhost anyway.
 */
function isSameOrigin(request: NextRequest): boolean {
  const expectedOrigin = process.env.BETTER_AUTH_URL
    ? new URL(process.env.BETTER_AUTH_URL).origin
    : request.nextUrl.origin;
  const originHeader = request.headers.get("origin");

  if (originHeader) {
    return originHeader === expectedOrigin;
  }

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      return new URL(referer).origin === expectedOrigin;
    } catch {
      return false;
    }
  }

  return false;
}

export const config = {
  matcher: [
    // Match everything except Next.js internals. The function body
    // discriminates further — static files (file-extension last
    // segment), `.well-known` probes, public auth pages (`/login`,
    // `/forgot`, `/reset/*`, `/invite/*`, `/share/*`), better-auth's
    // own routes, the Sentry tunnel, and `/api/*` all early-return
    // `passThrough()` to skip CSRF / rate-limit / session-gate while
    // still receiving the request-id stamp from the outer wrapper.
    //
    // Why everything-except-_next: sub-PR 2 of the audit overhaul
    // needs request-id stamping on every audit-emitting route,
    // including the public auth pages (`/login` POST →
    // `user.session_created`, `/invite/[token]` accept →
    // `user.created`, etc.). The narrower previous matcher excluded
    // those routes from the proxy entirely, so they wouldn't get
    // stamped. Audit-overhaul series doc: `docs/platform/audit.md`.
    "/((?!_next).*)",
  ],
};
