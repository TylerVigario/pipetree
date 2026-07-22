/// <reference types="vite/client" />
/**
 * Authz matrix — Layer 1: the anonymous-lockout sweep.
 *
 * A complete-by-construction guard that NO authenticated route is reachable
 * without credentials. The filesystem IS the registry: this discovers every
 * `route.ts` under `src/app/api` at load time (so a newly-added route is
 * covered automatically, with no list to maintain), and asserts that an
 * unauthenticated request to every exported HTTP method returns 401 — except
 * an explicit, justified public allowlist.
 *
 * Why this is the matrix's spine: `withApiContext` — and the entry-route
 * factory (`makeEntryCollectionRoute` / `makeEntryDetailRoutes`) built on it —
 * runs the identity gate BEFORE it awaits params or body. So the 401
 * short-circuits with no fixtures, no DB rows, no valid input: one sweep pins
 * the entire typed-entry rollout against a route accidentally shipping open. New
 * authed route → covered for free. New public route → the test fails until
 * it's consciously added to the allowlist below.
 *
 * Layer 2 (per-role / per-source 403 expectations, derived from each route's
 * declared policy) builds on this same discovered registry and is tracked
 * separately.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

type RouteModule = Record<string, unknown>;
type RouteHandler = (
  req: NextRequest,
  segment: { params: Promise<Record<string, string>> },
) => Promise<Response>;

/**
 * Routes that are public BY DESIGN — an unauthenticated request is correct,
 * so they're exempt from the 401 sweep. Keyed by discovered route path. Every
 * entry is asserted to match a real route below, so a rename or removal trips
 * the test rather than silently widening the public surface. Each was verified
 * to carry no auth gate (no `getApiContext` / `withApiContext`).
 */
const PUBLIC_ALLOWLIST = new Set<string>([
  "/api/health", // liveness/readiness probe
  "/api/auth/[...all]", // better-auth: login / logout / session / callbacks
  "/api/invites/accept", // token-bearing invite acceptance, pre-login
  "/api/password-reset/request", // email-driven, pre-login
  "/api/password-reset/accept", // reset-token-driven, pre-login
  "/api/branding/logo", // public logo asset (login page + emails)
  "/api/reports", // Reporting API collector — browser-delivered crash reports, no credentials
  // Share-link byte route — the capability token in the path IS the
  // credential (docs/platform/share-links.md); dead tokens 404, never 401.
  "/api/share/[token]/attachments/[id]",
]);

// The filesystem is the registry. `import.meta.glob` is statically analyzable
// by Vite, so it transforms + alias-resolves every matched module for us
// (lazy loaders — we import per-test).
const routeModules = import.meta.glob<RouteModule>("/src/app/api/**/route.ts");

/** "/src/app/api/submissions/[id]/lock/route.ts" → "/api/submissions/[id]/lock" */
function pathForKey(key: string): string {
  return key.replace(/^\/src\/app/, "").replace(/\/route\.ts$/, "");
}

const ROUTES = Object.keys(routeModules)
  .map((key) => ({ path: pathForKey(key), load: routeModules[key] }))
  .sort((a, b) => a.path.localeCompare(b.path));

const authedRoutes = ROUTES.filter((r) => !PUBLIC_ALLOWLIST.has(r.path));

describe("authz matrix — anonymous-lockout sweep", () => {
  it("discovers the route tree (glob is wired, not silently empty)", () => {
    // Guards against a broken glob pattern vacuously passing the whole suite.
    expect(ROUTES.length).toBeGreaterThanOrEqual(80);
  });

  it("every public-allowlist entry still matches a real route (no rot)", () => {
    const discovered = new Set(ROUTES.map((r) => r.path));
    for (const pub of PUBLIC_ALLOWLIST) {
      expect(discovered.has(pub), `allowlisted public route ${pub} no longer exists`).toBe(true);
    }
  });

  describe.each(authedRoutes)("$path", ({ path, load }) => {
    it("rejects an anonymous caller with 401 on every exported method", async () => {
      const mod = await load();
      const methods = HTTP_METHODS.filter((m) => typeof mod[m] === "function");
      expect(methods.length, `${path} exports no HTTP handlers to test`).toBeGreaterThan(0);

      for (const method of methods) {
        const handler = mod[method] as RouteHandler;
        const req = new NextRequest(`http://localhost${path}`, {
          method,
          headers: { "x-request-id": "req_test0000000000000000000000" },
        });
        // No cookie, no bearer → anonymous. The gate short-circuits before
        // params/body, so empty params are never read.
        const res = await handler(req, { params: Promise.resolve({}) });
        expect(res.status, `${method} ${path} must reject anon with 401`).toBe(401);
      }
    });
  });
});
