/// <reference types="vite/client" />
/**
 * Authz matrix — Layer 4a: submission-keyed resource ownership.
 *
 * L1–L3 pin the IDENTITY gate (who you are). L4 pins RESOURCE ownership: a
 * caller who passes the identity gate but doesn't own — or collaborate on, or
 * PM-supervise — a submission must be denied 403 by the in-handler
 * `canAccessSubmission` / `canAccessOwn` check.
 *
 * Scope (4a) = the submission-keyed routes that take the submission id as a
 * PATH param and run the resource check right after loading it: every
 * single-id route under `/api/submissions/[id]` (no further dynamic segment)
 * plus the realtime SSE route. For these, a non-owner reaches the 403 with
 * just one real submission — no sub-resource fixtures. Routes that load a
 * sub-resource first (entry `[entryId]`, draft `[draftId]`, attachment `[id]`)
 * return 404 on a non-existent child *before* the check, so they need real
 * per-child fixtures — deferred to L4b.
 *
 * Complete-by-construction within the scope: the routes are discovered from
 * the filesystem, so a new submission sub-route is asserted to enforce
 * ownership automatically. A non-403 here is a finding — a missing resource
 * check. (Owner role is irrelevant; the *caller* is what's checked. Status
 * preconditions are 409s that the routes deliberately evaluate AFTER the 403,
 * so a submitted fixture is fine.)
 */

import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";

const REQ_ID = "req_test0000000000000000000000";
const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

type RouteModule = Record<string, unknown>;
type Handler = (
  req: NextRequest,
  segment: { params: Promise<Record<string, string>> },
) => Promise<Response>;

// Full tree (literal `[id]` is a glob character-class, so we can't pattern on
// it — discover everything, then filter in JS where `[id]` is a plain string).
const routeModules = import.meta.glob<RouteModule>("/src/app/api/**/route.ts");

function pathForKey(key: string): string {
  return key.replace(/^\/src\/app/, "").replace(/\/route\.ts$/, "");
}

/**
 * Single-id submission-keyed routes: keyed by the submission id in the path,
 * resource check right after the load. Excludes routes with a further dynamic
 * segment (`[entryId]`/`[draftId]`/`[userId]`) — those load the child first
 * and 404 on a ghost id before the check (L4b).
 */
function isSubmissionKeyedSingleId(path: string): boolean {
  if (path === "/api/realtime/submissions/[id]") return true;
  const prefix = "/api/submissions/[id]";
  if (path === prefix) return true;
  if (!path.startsWith(`${prefix}/`)) return false;
  return !path.slice(prefix.length + 1).includes("[");
}

const ROUTES = Object.keys(routeModules)
  .map((key) => ({ path: pathForKey(key), load: routeModules[key] }))
  .filter((r) => isSubmissionKeyedSingleId(r.path))
  .sort((a, b) => a.path.localeCompare(b.path));

let submissionId: number;
let ownerId: number;
let caller: { userId: number; cookie: string };

beforeAll(async () => {
  const world = await buildBaselineWorld(prisma); // owner = world.userId
  ownerId = world.userId;
  const sub = await makeSubmission(prisma, world);
  submissionId = sub.id;
  // A different operator — passes the identity gate, but is neither owner nor
  // collaborator nor PM, so every resource check must deny them.
  caller = await loginAs("operator");
});

describe("authz matrix — submission-keyed resource ownership", () => {
  it("discovers the single-id submission route set (glob + filter wired)", () => {
    expect(ROUTES.length).toBeGreaterThanOrEqual(20);
  });

  it("fixture sanity: the caller is not the submission owner", () => {
    expect(caller.userId).not.toBe(ownerId);
  });

  describe.each(ROUTES)("$path", ({ path, load }) => {
    it("denies a non-owner with 403 on every exported method", async () => {
      const mod = await load();
      const methods = HTTP_METHODS.filter((m) => typeof mod[m] === "function");
      expect(methods.length, `${path} exports no HTTP handlers`).toBeGreaterThan(0);

      for (const method of methods) {
        const handler = mod[method] as Handler;
        // `/changes` validates its required `since` cursor BEFORE the resource
        // check (a 400 leaks no resource state, so the ordering is fine). Carry
        // a benign value so the request reaches `canAccessSubmission`; every
        // other route ignores the extra query param.
        const url = `http://localhost${path}?since=2020-01-01T00:00:00.000Z`;
        const headers = { "x-request-id": REQ_ID, cookie: caller.cookie };
        // Resource check runs before any body parse on these routes, so the
        // body is irrelevant — `{}` on non-GET just keeps `request.json()`
        // from throwing in the (unreached) post-check path.
        const req =
          method === "GET"
            ? new NextRequest(url, { method, headers })
            : new NextRequest(url, {
                method,
                headers: { ...headers, "content-type": "application/json" },
                body: "{}",
              });
        const res = await handler(req, { params: Promise.resolve({ id: String(submissionId) }) });
        expect(
          res.status,
          `non-owner must be denied 403 on ${method} ${path}, got ${res.status}`,
        ).toBe(403);
      }
    });
  });
});
