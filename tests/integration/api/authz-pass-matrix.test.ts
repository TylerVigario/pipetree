/// <reference types="vite/client" />
/**
 * Authz matrix — Layer 3: the role/source PASS sweep.
 *
 * The dual of Layer 2's deny sweep. For every discovered route, asserts each
 * caller-class its declared policy ADMITS reaches *past* the identity gate
 * (status ∉ {401, 403}). Together the three layers pin the full identity gate
 * for every route: L1 anon→401, L2 denied→403, L3 admitted→through. This is
 * also where service-token ACCEPTANCE is proven — that a token is admitted on
 * the inspection / `authenticated` / `canSubmit` routes, the complement of
 * L2's token-rejection assertions.
 *
 * Unlike L1/L2, PASS must run the handler: the gate's allow decision is only
 * observable downstream. To stay side-effect-free, every call uses a GHOST
 * resource id — id-scoped handlers short-circuit at not-found (404), and
 * body-bearing collection handlers reject empty input (400). Both are well
 * clear of {401, 403} and neither mutates (validation / existence checks run
 * before any write). Resource-level authz (`canAccessSubmission` /
 * `canAccessOwn`) is therefore NOT asserted here — the ghost id trips
 * not-found before those run; exercising them needs real fixtures (a later
 * layer).
 */

import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { loginAs } from "../../helpers/auth";
import type { PolicyName } from "@/lib/api/with-api-context";

const REQ_ID = "req_test0000000000000000000000";
const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

// A resource that never exists, so id-scoped handlers short-circuit at
// not-found (404) before touching anything. Covers every dynamic segment name
// in the tree; extra keys are harmless to handlers that don't read them.
const GHOST_PARAMS = {
  id: "999999999",
  entryId: "999999999",
  userId: "999999999",
  uploadId: "ghost-upload-id",
  n: "0",
};

type RouteModule = Record<string, unknown>;
type DiscoveredHandler = ((
  request: NextRequest,
  segment: { params: Promise<Record<string, string>> },
) => Promise<Response>) & { policyName?: PolicyName | null };

// Same public allowlist as L1/L2 — no policy gate, nothing to assert.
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

function pathForKey(key: string): string {
  return key.replace(/^\/src\/app/, "").replace(/\/route\.ts$/, "");
}

const ROUTES = Object.keys(routeModules)
  .map((key) => ({ path: pathForKey(key), load: routeModules[key] }))
  .filter((r) => !PUBLIC_ALLOWLIST.has(r.path))
  .sort((a, b) => a.path.localeCompare(b.path));

type CallerKey = "operator" | "manager" | "admin" | "service";

/**
 * Per policy, the callers it ADMITS (must reach past the gate). Complement of
 * L2's DENY within {operator, manager, admin, service}. From guards.ts:
 * `authenticated` admits everyone; `session` admits all session roles (not
 * tokens); `canSubmit` admits all session roles + tokens; `pmOnly` admits
 * manager/admin; `admin` admits admin only.
 */
const ALLOW: Record<PolicyName, CallerKey[]> = {
  authenticated: ["operator", "manager", "admin", "service"],
  session: ["operator", "manager", "admin"],
  canSubmit: ["operator", "manager", "admin", "service"],
  pmOnly: ["manager", "admin"],
  admin: ["admin"],
};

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

describe("authz matrix — role/source PASS sweep", () => {
  describe.each(ROUTES)("$path", ({ path, load }) => {
    it("admits every caller its declared policy allows (past the gate)", async () => {
      const mod = await load();
      const handlers = methodsOf(mod);
      expect(handlers.length, `${path} exports no HTTP handlers`).toBeGreaterThan(0);

      // Fresh service token per route — keeps each well under getApiContext's
      // per-token rate limit (100/min); a shared token exhausts mid-sweep.
      let serviceHdr: Record<string, string> | null = null;
      const serviceHeaders = async (): Promise<Record<string, string>> => {
        serviceHdr ??= { "x-request-id": REQ_ID, authorization: `Bearer ${await mintToken()}` };
        return serviceHdr;
      };

      for (const { method, handler } of handlers) {
        const policyName = handler.policyName;
        if (policyName === null || policyName === undefined) {
          throw new Error(
            `${method} ${path}: no discoverable policy (policyName=${String(policyName)}) — not on withApiContext?`,
          );
        }

        for (const caller of ALLOW[policyName]) {
          const headers = caller === "service" ? await serviceHeaders() : sessionHeaders[caller]();
          // Non-GET: send `{}` so `request.json()` parses (handlers vary on
          // guarding an empty body) and the call reaches the handler's own
          // validation → 400, never a parse throw. With a required-field
          // schema `{}` fails validation before any write, and the ghost id
          // trips not-found — so nothing mutates. GET takes no body.
          const url = `http://localhost${path}`;
          const req =
            method === "GET"
              ? new NextRequest(url, { method, headers })
              : new NextRequest(url, {
                  method,
                  headers: { ...headers, "content-type": "application/json" },
                  body: "{}",
                });
          const res = await handler(req, { params: Promise.resolve(GHOST_PARAMS) });
          // The gate ADMITS this caller, so the response must come from the
          // handler (404/400/2xx via the ghost id), never the gate (401/403).
          expect(
            [401, 403],
            `${caller} must reach past the gate on ${method} ${path} (policy: ${policyName}), got ${res.status}`,
          ).not.toContain(res.status);
        }
      }
    });
  });
});
