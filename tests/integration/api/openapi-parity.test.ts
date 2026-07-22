/**
 * OpenAPI ↔ route-tree parity sweep — the contract-surface analog of the
 * authz matrices' "the filesystem IS the registry" rule.
 *
 * tests/unit/openapi-spec.test.ts asserts one direction only: what the
 * generator registers is well-formed (refs resolve, security matches
 * guard intent). Nothing asserted the OTHER direction — that every
 * route file actually has a registered operation — because Phase B's
 * completeness was achieved manually (every route got migrated) and
 * then enforced by nothing. A new route could ship with zero OpenAPI
 * presence and no test would trip (which `/api/reports` promptly did).
 *
 * This sweep closes both directions:
 *
 *  1. every discovered `route.ts` export (GET/POST/…) appears in the
 *     generated spec at its `{param}`-translated path, OR the route is
 *     on the explicit CONTRACT_EXEMPT list;
 *  2. every exemption still matches a real route AND stays absent from
 *     the spec (a documented exemption is stale — delete the entry);
 *  3. every spec path maps back to a real route file (no phantom docs
 *     for routes that were moved or deleted).
 */

import { describe, expect, it } from "vitest";
import { generateOpenAPISpec } from "@/lib/openapi";

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;

type RouteModule = Record<string, unknown>;

/**
 * Routes deliberately outside the documented API contract. Each entry is
 * asserted below to (a) still exist as a route file and (b) remain absent
 * from the spec — so renames and late documentation both trip the test
 * instead of silently rotting the list.
 */
const CONTRACT_EXEMPT = new Set<string>([
  // better-auth mounts its own surface (login/logout/session/callbacks);
  // documenting it would mean hand-mirroring a third-party contract.
  "/api/auth/[...all]",
  // Reporting API collector — browser-delivered crash reports, not an
  // operator/service-callable endpoint. See src/app/api/reports/route.ts.
  "/api/reports",
]);

// Same discovery as the authz matrices: import.meta.glob is statically
// analyzable, so Vite transforms + alias-resolves every matched module.
const routeModules = import.meta.glob<RouteModule>("/src/app/api/**/route.ts");

/** "/src/app/api/submissions/[id]/lock/route.ts" → "/api/submissions/[id]/lock" */
function pathForKey(key: string): string {
  return key.replace(/^\/src\/app/, "").replace(/\/route\.ts$/, "");
}

/** "/api/submissions/[id]/drafts/[draftId]" → "/api/submissions/{id}/drafts/{draftId}" */
function specPathFor(routePath: string): string {
  return routePath.replace(/\[(\.\.\.)?([^\]]+)\]/g, "{$2}");
}

const ROUTES = Object.keys(routeModules)
  .map((key) => ({ path: pathForKey(key), load: routeModules[key] }))
  .sort((a, b) => a.path.localeCompare(b.path));

const spec = generateOpenAPISpec();
const specPaths = spec.paths as Record<string, Record<string, unknown>>;

const documentedRoutes = ROUTES.filter((r) => !CONTRACT_EXEMPT.has(r.path));

describe("OpenAPI ↔ route-tree parity", () => {
  it("discovers the route tree (glob is wired, not silently empty)", () => {
    expect(ROUTES.length).toBeGreaterThanOrEqual(80);
  });

  it("every exemption matches a real route (no rot)", () => {
    const discovered = new Set(ROUTES.map((r) => r.path));
    for (const exempt of CONTRACT_EXEMPT) {
      expect(discovered.has(exempt), `exempt route ${exempt} no longer exists`).toBe(true);
    }
  });

  it("every exemption stays undocumented (a documented exemption is stale)", () => {
    for (const exempt of CONTRACT_EXEMPT) {
      expect(
        specPaths[specPathFor(exempt)],
        `${exempt} is documented in the spec — remove it from CONTRACT_EXEMPT`,
      ).toBeUndefined();
    }
  });

  it("every spec path maps back to a real route file (no phantom docs)", () => {
    const specPathsFromRoutes = new Set(ROUTES.map((r) => specPathFor(r.path)));
    const phantoms = Object.keys(specPaths).filter((p) => !specPathsFromRoutes.has(p));
    expect(phantoms, `spec paths with no route file: ${phantoms.join(", ")}`).toEqual([]);
  });

  it("every operation tag is declared in the global tags list", () => {
    // The top-level `tags` array drives grouping + descriptions in the
    // docs UI; an operation tag missing from it renders ungrouped and
    // undescribed. Caught live when "Branding" shipped undeclared.
    const declared = new Set(
      ((spec as { tags?: { name: string }[] }).tags ?? []).map((t) => t.name),
    );
    const undeclared = new Set<string>();
    for (const item of Object.values(specPaths)) {
      for (const op of Object.values(item)) {
        for (const tag of (op as { tags?: string[] }).tags ?? []) {
          if (!declared.has(tag)) undeclared.add(tag);
        }
      }
    }
    expect(
      [...undeclared],
      `operation tags missing from the global tags list: ${[...undeclared].join(", ")}`,
    ).toEqual([]);
  });

  describe.each(documentedRoutes)("$path", ({ path, load }) => {
    it("documents every exported method in the spec", async () => {
      const mod = await load();
      const methods = HTTP_METHODS.filter((m) => typeof mod[m] === "function");
      expect(methods.length, `${path} exports no HTTP handlers`).toBeGreaterThan(0);

      const specPath = specPathFor(path);
      const item = specPaths[specPath];
      expect(
        item,
        `${specPath} missing from the OpenAPI spec — register the operation or add ${path} to CONTRACT_EXEMPT`,
      ).toBeDefined();
      for (const method of methods) {
        expect(
          item[method.toLowerCase()],
          `${method} ${specPath} is implemented but undocumented`,
        ).toBeDefined();
      }
    });
  });
});
