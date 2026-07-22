/// <reference types="vite/client" />
/**
 * Authz matrix — Layer 2: the role/source deny sweep.
 *
 * Builds on Layer 1's filesystem discovery (authz-anon-matrix.test.ts). Where
 * L1 asserts "no authed route is reachable by anon", L2 asserts the per-caller
 * role gate: for every route, each caller-class its declared policy must
 * REJECT gets 403.
 *
 * The route→policy mapping is NOT hand-maintained. `withApiContext` stamps
 * `policyName` on every wrapped handler — and the entry-route factory
 * (`makeEntryCollectionRoute` / `makeEntryDetailRoutes`) wraps through
 * `withApiContext` too, so factory routes carry it as well. The matrix reads
 * that tag, so a new route is covered the moment it ships, and a route that
 * bypasses the wrapper (no tag) trips the completeness guard below.
 *
 * Fixture-free by construction: the identity gate short-circuits BEFORE the
 * handler awaits params/body, so a denied caller gets 403 with no DB rows and
 * no side effects. Only the DENY direction is exercised here. The PASS
 * direction (authorized callers aren't wrongly blocked) and resource-level
 * authz (`canAccessSubmission` / `canAccessOwn`, which run after the gate and
 * need real fixtures) are a separate layer.
 */

import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { loginAs } from "../../helpers/auth";
import type { PolicyName } from "@/lib/api/with-api-context";

/**
 * A handler as discovered off a route module: it *should* be a `WrappedRoute`
 * carrying `policyName`, but a route that bypassed `withApiContext` won't be —
 * so `policyName` is read as possibly-`undefined` and the completeness guard
 * rejects that (a deterministic "no policy" failure, not a cryptic crash).
 */
type DiscoveredHandler = ((
  request: NextRequest,
  segment: { params: Promise<unknown> },
) => Promise<Response>) & { policyName?: PolicyName | null };

const REQ_ID = "req_test0000000000000000000000";
const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

type RouteModule = Record<string, unknown>;

// Same public allowlist as Layer 1 — these carry no policy gate, so there's
// no role contract to assert.
const PUBLIC_ALLOWLIST = new Set<string>([
  "/api/health",
  "/api/auth/[...all]",
  "/api/invites/accept",
  "/api/password-reset/request",
  "/api/password-reset/accept",
  "/api/branding/logo",
  "/api/reports", // Reporting API collector — browser-delivered crash reports, no credentials
  // Share-link byte route — the capability token in the path IS the
  // credential (docs/platform/share-links.md); dead tokens 404, never 401.
  "/api/share/[token]/attachments/[id]",
]);

const routeModules = import.meta.glob<RouteModule>("/src/app/api/**/route.ts");

/** "/src/app/api/submissions/[id]/lock/route.ts" → "/api/submissions/[id]/lock" */
function pathForKey(key: string): string {
  return key.replace(/^\/src\/app/, "").replace(/\/route\.ts$/, "");
}

const ROUTES = Object.keys(routeModules)
  .map((key) => ({ path: pathForKey(key), load: routeModules[key] }))
  .filter((r) => !PUBLIC_ALLOWLIST.has(r.path))
  .sort((a, b) => a.path.localeCompare(b.path));

type CallerKey = "operator" | "manager" | "admin" | "service";

/**
 * Per policy, the callers it must reject (→ 403). Anon (→ 401) is Layer 1.
 * Derived from guards.ts against the real role set (admin > manager >
 * operator; no `viewer` in the UserRole enum): `session` rejects service
 * tokens; `canSubmit` rejects nobody here (every session role is an editor,
 * and tokens pass — its only exclusion would be a viewer, which doesn't
 * exist); `pmOnly` rejects operator + tokens; `admin` rejects all but
 * session-admin; `authenticated` rejects nobody (resource gates handle the
 * rest downstream).
 */
const DENY: Record<PolicyName, CallerKey[]> = {
  authenticated: [],
  session: ["service"],
  canSubmit: [],
  pmOnly: ["operator", "service"],
  admin: ["manager", "operator", "service"],
};

// Session cookies, committed once (the rollback wrapper is opt-in and unused
// here, matching the api-test convention of self-owned committed fixtures).
type SessionCaller = Exclude<CallerKey, "service">;
let sessionHeaders: Record<SessionCaller, () => Record<string, string>>;

async function mintToken(): Promise<string> {
  const raw = "vst_" + randomBytes(32).toString("hex");
  await prisma.serviceToken.create({
    data: {
      name: "authz-matrix-token",
      keyHash: await hashPassword(raw),
      keyPrefix: raw.slice(0, 12),
      active: true,
    },
  });
  return raw;
}

beforeAll(async () => {
  const [operator, manager, admin] = await Promise.all([
    loginAs("operator"),
    loginAs("manager"),
    loginAs("admin"),
  ]);
  sessionHeaders = {
    operator: () => ({ "x-request-id": REQ_ID, cookie: operator.cookie }),
    manager: () => ({ "x-request-id": REQ_ID, cookie: manager.cookie }),
    admin: () => ({ "x-request-id": REQ_ID, cookie: admin.cookie }),
  };
});

function methodsOf(mod: RouteModule): { method: string; handler: DiscoveredHandler }[] {
  return HTTP_METHODS.filter((m) => typeof mod[m] === "function").map((method) => ({
    method,
    handler: mod[method] as DiscoveredHandler,
  }));
}

describe("authz matrix — role/source deny sweep", () => {
  describe.each(ROUTES)("$path", ({ path, load }) => {
    it("enforces its declared policy: every rejected caller gets 403", async () => {
      const mod = await load();
      const handlers = methodsOf(mod);
      expect(handlers.length, `${path} exports no HTTP handlers`).toBeGreaterThan(0);

      // A fresh service token per route keeps each well under getApiContext's
      // per-token rate limit (100/min) — one shared token would be exhausted
      // partway through the sweep and start resolving to 401 instead of 403.
      let serviceHdr: Record<string, string> | null = null;
      const serviceHeaders = async (): Promise<Record<string, string>> => {
        serviceHdr ??= { "x-request-id": REQ_ID, authorization: `Bearer ${await mintToken()}` };
        return serviceHdr;
      };

      for (const { method, handler } of handlers) {
        const policyName = handler.policyName;
        // Completeness guard: an authed route MUST be on withApiContext, so
        // its policy is discoverable. `undefined` means the route bypassed the
        // wrapper entirely (no tag); `null` means it was wrapped but the policy
        // wasn't in the reverse map. Either is a hole the matrix can't reason
        // about — fail loudly and deterministically rather than crash on
        // `DENY[undefined]`.
        if (policyName === null || policyName === undefined) {
          throw new Error(
            `${method} ${path}: no discoverable policy (policyName=${String(policyName)}) — not on withApiContext?`,
          );
        }

        for (const caller of DENY[policyName]) {
          const headers = caller === "service" ? await serviceHeaders() : sessionHeaders[caller]();
          const req = new NextRequest(`http://localhost${path}`, { method, headers });
          // Gate short-circuits before params/body; empty params are never read.
          const res = await handler(req, { params: Promise.resolve({}) });
          expect(
            res.status,
            `${caller} must be denied 403 on ${method} ${path} (policy: ${policyName})`,
          ).toBe(403);
        }
      }
    });
  });
});
