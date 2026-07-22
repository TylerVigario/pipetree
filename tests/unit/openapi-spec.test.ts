/**
 * Guards the zod-native OpenAPI generator (Phase B). The spec is a build
 * artifact (`public/docs/openapi.json` via `npm run docs:api`) assembled
 * entirely in code — no `@openapi` JSDoc, no `swagger-jsdoc`. These assert the
 * structural invariants:
 *
 *  - every code-defined operation lands in `paths`,
 *  - responses reference real `#/components/schemas/*` entries derived from the
 *    Phase-A zod contracts (the old JSDoc had bare descriptions, no refs),
 *  - every schema + response $ref resolves.
 *
 * Per-cluster blocks below mirror the B1/B2/B3 migration; the ref-resolution
 * sweeps cover the whole spec and need no per-route upkeep.
 */

import { describe, expect, it } from "vitest";
import { generateOpenAPISpec } from "@/lib/openapi";

const spec = generateOpenAPISpec();
const paths = spec.paths as Record<string, Record<string, Record<string, unknown>>>;
const componentsRoot = spec.components as {
  schemas?: Record<string, unknown>;
  responses?: Record<string, unknown>;
};
const components = componentsRoot.schemas ?? {};
const responseComponents = componentsRoot.responses ?? {};

function op(path: string, method: string) {
  const o = paths[path]?.[method] as
    | {
        responses?: Record<string, unknown>;
        requestBody?: { content?: Record<string, { schema?: unknown }> };
        security?: Array<Record<string, unknown>>;
        parameters?: Array<{ name: string; required?: boolean }>;
      }
    | undefined;
  expect(o, `${method.toUpperCase()} ${path} should exist in the spec`).toBeDefined();
  return o!;
}

function schemaRef(node: unknown): string | undefined {
  const content = (node as { content?: Record<string, { schema?: unknown }> })?.content?.[
    "application/json"
  ]?.schema as { $ref?: string; items?: { $ref?: string } } | undefined;
  return content?.$ref ?? content?.items?.$ref;
}

describe("OpenAPI spec generation (Phase B)", () => {
  it("merges code-defined clients/trucks operations into paths", () => {
    expect(op("/api/clients", "get")).toBeTruthy();
    expect(op("/api/clients", "post")).toBeTruthy();
    expect(op("/api/clients/{id}", "patch")).toBeTruthy();
    expect(op("/api/trucks", "get")).toBeTruthy();
    expect(op("/api/trucks", "post")).toBeTruthy();
    expect(op("/api/trucks/{id}", "get")).toBeTruthy();
    expect(op("/api/trucks/{id}", "patch")).toBeTruthy();
    expect(op("/api/trucks/{id}", "delete")).toBeTruthy();
  });

  it("registers response-schema components from the zod contracts", () => {
    for (const name of ["ClientOption", "ClientResponse", "TruckOption", "TruckResponse"]) {
      expect(components, `component ${name} should be registered`).toHaveProperty(name);
    }
  });

  it("references those components from the success responses", () => {
    expect(schemaRef(op("/api/clients", "get").responses!["200"])).toBe(
      "#/components/schemas/ClientOption",
    );
    expect(schemaRef(op("/api/clients", "post").responses!["201"])).toBe(
      "#/components/schemas/ClientResponse",
    );
    expect(schemaRef(op("/api/trucks", "get").responses!["200"])).toBe(
      "#/components/schemas/TruckOption",
    );
    expect(schemaRef(op("/api/trucks/{id}", "patch").responses!["200"])).toBe(
      "#/components/schemas/TruckResponse",
    );
  });

  it("advertises bearer only where a guard deliberately admits tokens", () => {
    const schemeNames = (o: { security?: Array<Record<string, unknown>> }) =>
      (o.security ?? []).flatMap((s) => Object.keys(s)).sort();

    // POST /api/clients gates on canSubmit, which admits service tokens.
    expect(schemeNames(op("/api/clients", "post"))).toEqual(["bearer", "session"]);

    // The reads gate only on getApiContext — token access is the transitional
    // bypass targeted for /api/ingest/*, so the contract stays session-only.
    expect(schemeNames(op("/api/clients", "get"))).toEqual(["session"]);
    expect(schemeNames(op("/api/trucks", "get"))).toEqual(["session"]);
    expect(schemeNames(op("/api/trucks/{id}", "get"))).toEqual(["session"]);
  });

  it("models the truck delete as a 204 (no content)", () => {
    const del = op("/api/trucks/{id}", "delete");
    expect(del.responses).toHaveProperty("204");
    expect(del.responses!["200"]).toBeUndefined();
  });

  it("every component $ref in the spec resolves", () => {
    const refs: string[] = [];
    const walk = (node: unknown) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (node && typeof node === "object") {
        for (const [k, v] of Object.entries(node)) {
          if (k === "$ref" && typeof v === "string" && v.startsWith("#/components/schemas/")) {
            refs.push(v.slice("#/components/schemas/".length));
          } else {
            walk(v);
          }
        }
      }
    };
    walk(paths);
    expect(refs.length).toBeGreaterThan(0);
    const missing = refs.filter((name) => !(name in components));
    expect(missing, `unresolved schema refs: ${[...new Set(missing)].join(", ")}`).toEqual([]);
  });

  it("every response $ref in the spec resolves", () => {
    const refs: string[] = [];
    const walk = (node: unknown) => {
      if (Array.isArray(node)) return node.forEach(walk);
      if (node && typeof node === "object") {
        for (const [k, v] of Object.entries(node)) {
          if (k === "$ref" && typeof v === "string" && v.startsWith("#/components/responses/")) {
            refs.push(v.slice("#/components/responses/".length));
          } else {
            walk(v);
          }
        }
      }
    };
    walk(paths);
    expect(refs.length).toBeGreaterThan(0);
    const missing = refs.filter((name) => !(name in responseComponents));
    expect(missing, `unresolved response refs: ${[...new Set(missing)].join(", ")}`).toEqual([]);
  });

  it("every session-only operation documents a 403", () => {
    // A session-only op (`security` requires `session`, does NOT admit
    // `bearer`) rejects a service-token caller with 403 — so the contract
    // MUST document it. Public ops have empty security; token-admitting ops
    // carry `bearer`. Closes the silent gap that let the bare-read tightening
    // (typed-entry rollout) ship session-only ops with no documented 403.
    const HTTP = ["get", "post", "put", "patch", "delete"];
    const offenders: string[] = [];
    for (const [path, item] of Object.entries(paths)) {
      for (const method of HTTP) {
        const o = item[method] as
          | { security?: Array<Record<string, unknown>>; responses?: Record<string, unknown> }
          | undefined;
        if (!o?.security) continue;
        const schemes = o.security.flatMap((s) => Object.keys(s));
        if (schemes.includes("session") && !schemes.includes("bearer") && !o.responses?.["403"]) {
          offenders.push(`${method.toUpperCase()} ${path}`);
        }
      }
    }
    expect(offenders, `session-only ops missing a 403: ${offenders.join(", ")}`).toEqual([]);
  });
});

describe("entry-factory operations (Phase B B2)", () => {
  // The 20 typed-entry slugs (route dir = path segment). Kept literal so a
  // drift between the route tree and the generator surfaces here.
  const ENTRY_SLUGS = [
    "mainline-inspections",
    "lateral-inspections",
    "branch-inspections",
    "customer-accesses",
    "mainline-jetting-requests",
    "lateral-jetting-requests",
    "branch-jetting-requests",
    "mainline-jettings",
    "lateral-jettings",
    "branch-jettings",
    "lateral-cleanings",
    "branch-cleanings",
    "lateral-cleanout-requests",
    "branch-cleanout-requests",
    "lateral-cleanout-installs",
    "branch-cleanout-installs",
    "traffic-control-requests",
    "repair-requests",
    "notes",
    "address-notes",
  ];
  // Only the three inspection ingests accept service tokens (POST/DELETE).
  const TOKEN_INGEST = new Set([
    "mainline-inspections",
    "lateral-inspections",
    "branch-inspections",
  ]);

  const schemeNames = (o: { security?: Array<Record<string, unknown>> }) =>
    (o.security ?? []).flatMap((s) => Object.keys(s)).sort();
  const reqRef = (o: { requestBody?: { content?: Record<string, { schema?: unknown }> } }) =>
    (o.requestBody?.content?.["application/json"]?.schema as { $ref?: string } | undefined)?.$ref;

  it("generates POST + PATCH + DELETE for all 20 entry types", () => {
    for (const slug of ENTRY_SLUGS) {
      const post = op(`/api/submissions/{id}/${slug}`, "post");
      const patch = op(`/api/submissions/{id}/${slug}/{entryId}`, "patch");
      const del = op(`/api/submissions/{id}/${slug}/{entryId}`, "delete");
      // request + response refs on the data-bearing verbs
      expect(reqRef(post), `${slug} POST requestBody ref`).toMatch(
        /^#\/components\/schemas\/\w+Create$/,
      );
      expect(reqRef(patch), `${slug} PATCH requestBody ref`).toMatch(
        /^#\/components\/schemas\/\w+Patch$/,
      );
      expect(schemaRef(post.responses!["201"]), `${slug} POST 201 ref`).toMatch(/Entry$/);
      expect(schemaRef(patch.responses!["200"]), `${slug} PATCH 200 ref`).toMatch(/Entry$/);
      // Every POST can finalize a draft via fromDraftId, so every one documents
      // the 410 already-finalized response (regression guard).
      expect(post.responses!["410"], `${slug} POST 410`).toEqual({
        $ref: "#/components/responses/DraftGone",
      });
      // PATCH conflict is the shared optimistic-lock shape.
      expect(patch.responses!["409"], `${slug} PATCH 409`).toEqual({
        $ref: "#/components/responses/FieldConflict",
      });
      expect(del.responses, `${slug} DELETE is 204`).toHaveProperty("204");
      expect(del.responses!["200"]).toBeUndefined();
    }
  });

  it("advertises bearer on inspection POST/DELETE, session-only elsewhere", () => {
    for (const slug of ENTRY_SLUGS) {
      const post = op(`/api/submissions/{id}/${slug}`, "post");
      const del = op(`/api/submissions/{id}/${slug}/{entryId}`, "delete");
      const patch = op(`/api/submissions/{id}/${slug}/{entryId}`, "patch");
      const expected = TOKEN_INGEST.has(slug) ? ["bearer", "session"] : ["session"];
      expect(schemeNames(post), `${slug} POST security`).toEqual(expected);
      expect(schemeNames(del), `${slug} DELETE security`).toEqual(expected);
      // PATCH is always session-only regardless of ingest status.
      expect(schemeNames(patch), `${slug} PATCH security`).toEqual(["session"]);
    }
  });
});

describe("bespoke cluster operations (Phase B B3)", () => {
  const schemeNames = (o: { security?: Array<Record<string, unknown>> }) =>
    (o.security ?? []).flatMap((s) => Object.keys(s)).sort();

  it("migrates the submissions cluster with response refs", () => {
    expect(schemaRef(op("/api/submissions", "get").responses!["200"])).toBe(
      "#/components/schemas/SubmissionList",
    );
    expect(schemaRef(op("/api/submissions", "post").responses!["201"])).toBe(
      "#/components/schemas/SubmissionHeader",
    );
    expect(schemaRef(op("/api/submissions/{id}", "get").responses!["200"])).toBe(
      "#/components/schemas/SubmissionDetail",
    );
    // List 404s for token callers with unresolved operatorInitials.
    expect(op("/api/submissions", "get").responses).toHaveProperty("404");
    // changes `since` cursor is required (handler 400s when missing).
    const sinceParam = op("/api/submissions/{id}/changes", "get").parameters?.find(
      (p) => p.name === "since",
    );
    expect(sinceParam?.required).toBe(true);
    // lifecycle actions are bodyless 204s
    for (const action of ["submit", "lock", "unlock", "archive", "unarchive"]) {
      expect(op(`/api/submissions/{id}/${action}`, "post").responses).toHaveProperty("204");
    }
    // header PATCH is the field-level optimistic-lock surface → 409 FieldConflict
    expect(op("/api/submissions/{id}", "patch").responses!["409"]).toEqual({
      $ref: "#/components/responses/FieldConflict",
    });
    // draft PATCH: field-conflict 409 + finalized 410; DELETE: finalized 410
    expect(op("/api/submissions/{id}/drafts/{draftId}", "patch").responses!["409"]).toEqual({
      $ref: "#/components/responses/FieldConflict",
    });
    expect(op("/api/submissions/{id}/drafts/{draftId}", "patch").responses!["410"]).toEqual({
      $ref: "#/components/responses/DraftGone",
    });
    expect(op("/api/submissions/{id}/drafts/{draftId}", "delete").responses!["410"]).toEqual({
      $ref: "#/components/responses/DraftGone",
    });
  });

  it("migrates the projects cluster with response refs", () => {
    expect(schemaRef(op("/api/projects", "get").responses!["200"])).toBe(
      "#/components/schemas/ProjectList",
    );
    expect(schemaRef(op("/api/projects/{id}", "get").responses!["200"])).toBe(
      "#/components/schemas/ProjectSummary",
    );
    expect(schemaRef(op("/api/projects/{id}/completion", "get").responses!["200"])).toBe(
      "#/components/schemas/ProjectCompletion",
    );
    expect(schemaRef(op("/api/projects/{id}/pipe-ids", "get").responses!["200"])).toBe(
      "#/components/schemas/IdSuggestions",
    );
  });

  it("advertises bearer only on the canSubmit/canAccessSubmission surface", () => {
    // canSubmit / canAccessSubmission deliberately admit tokens → bearer
    expect(schemeNames(op("/api/submissions", "post"))).toEqual(["bearer", "session"]);
    expect(schemeNames(op("/api/submissions/{id}", "get"))).toEqual(["bearer", "session"]);
    expect(schemeNames(op("/api/submissions/{id}/submit", "post"))).toEqual(["bearer", "session"]);
    expect(schemeNames(op("/api/projects", "post"))).toEqual(["bearer", "session"]);
    // canAccessOwn (collaborators), isPmPlus/isAdmin, session-checked
    // completion, and the drafts surface are session-only
    expect(schemeNames(op("/api/submissions/{id}/collaborators", "post"))).toEqual(["session"]);
    expect(schemeNames(op("/api/projects/{id}", "patch"))).toEqual(["session"]);
    expect(schemeNames(op("/api/projects/{id}/completion", "get"))).toEqual(["session"]);
    // Drafts gate on `ctx.source !== "session"` before the resource check.
    expect(schemeNames(op("/api/submissions/{id}/drafts", "post"))).toEqual(["session"]);
    expect(schemeNames(op("/api/submissions/{id}/drafts/{draftId}", "patch"))).toEqual(["session"]);
    expect(schemeNames(op("/api/submissions/{id}/drafts/{draftId}", "delete"))).toEqual([
      "session",
    ]);
  });
});

describe("users / auth / platform clusters (Phase B B3b)", () => {
  const schemeNames = (o: { security?: Array<Record<string, unknown>> }) =>
    (o.security ?? []).flatMap((s) => Object.keys(s)).sort();

  it("migrates the clusters with response refs", () => {
    expect(schemaRef(op("/api/users", "get").responses!["200"])).toBe(
      "#/components/schemas/UserList",
    );
    expect(schemaRef(op("/api/users", "post").responses!["201"])).toBe(
      "#/components/schemas/UserResponse",
    );
    expect(schemaRef(op("/api/users/check-availability", "get").responses!["200"])).toBe(
      "#/components/schemas/CheckAvailability",
    );
    expect(schemaRef(op("/api/service-tokens", "post").responses!["201"])).toBe(
      "#/components/schemas/ServiceTokenCreated",
    );
    expect(schemaRef(op("/api/settings", "get").responses!["200"])).toBe(
      "#/components/schemas/SettingsResponse",
    );
    expect(schemaRef(op("/api/profile", "get").responses!["200"])).toBe(
      "#/components/schemas/ProfileResponse",
    );
    expect(schemaRef(op("/api/invites/accept", "post").responses!["200"])).toBe(
      "#/components/schemas/AuthAccept",
    );
  });

  it("marks the public auth endpoints with empty security + 429 on the accept flows", () => {
    for (const path of [
      "/api/invites/accept",
      "/api/password-reset/request",
      "/api/password-reset/accept",
    ]) {
      expect(schemeNames(op(path, "post")), `${path} is public`).toEqual([]);
    }
    expect(op("/api/invites/accept", "post").responses!["429"]).toEqual({
      $ref: "#/components/responses/TooManyRequests",
    });
    expect(op("/api/password-reset/accept", "post").responses!["429"]).toEqual({
      $ref: "#/components/responses/TooManyRequests",
    });
  });

  it("keeps the entire authenticated B3b surface session-only", () => {
    const sessionOnly = [
      ["/api/users", "get"],
      ["/api/users", "post"],
      ["/api/users/{id}", "patch"],
      ["/api/users/{id}", "delete"],
      ["/api/users/check-availability", "get"],
      ["/api/service-tokens", "post"],
      ["/api/settings", "patch"],
      ["/api/profile", "get"],
      ["/api/profile", "patch"],
      ["/api/profile/sessions/{id}", "delete"],
    ] as const;
    for (const [path, method] of sessionOnly) {
      expect(schemeNames(op(path, method)), `${method} ${path}`).toEqual(["session"]);
    }
  });
});

describe("attachments / PM-actions / edge clusters (Phase B B3c)", () => {
  const schemeNames = (o: { security?: Array<Record<string, unknown>> }) =>
    (o.security ?? []).flatMap((s) => Object.keys(s)).sort();
  const contentTypes = (node: unknown) =>
    Object.keys((node as { content?: Record<string, unknown> })?.content ?? {});

  it("migrates the clusters with response refs", () => {
    expect(schemaRef(op("/api/attachments", "get").responses!["200"])).toBe(
      "#/components/schemas/AttachmentList",
    );
    expect(schemaRef(op("/api/attachments/init", "post").responses!["201"])).toBe(
      "#/components/schemas/UploadInitResponse",
    );
    expect(
      schemaRef(op("/api/attachments/sessions/{uploadId}/complete", "post").responses!["201"]),
    ).toBe("#/components/schemas/AttachmentRead");
    expect(schemaRef(op("/api/entries/{entryId}/qc", "patch").responses!["200"])).toBe(
      "#/components/schemas/QcResponse",
    );
    expect(schemaRef(op("/api/entries/{entryId}/verify", "patch").responses!["200"])).toBe(
      "#/components/schemas/VerifyResponse",
    );
    expect(schemaRef(op("/api/mainline-taps/{id}", "patch").responses!["200"])).toBe(
      "#/components/schemas/MainlineTapResponse",
    );
    expect(schemaRef(op("/api/places/autocomplete", "get").responses!["200"])).toBe(
      "#/components/schemas/PlaceAutocomplete",
    );
    // accept has no response body (204)
    expect(op("/api/entries/{entryId}/accept", "patch").responses).toHaveProperty("204");
  });

  it("models binary + SSE bodies with the right content types", () => {
    // attachment serve returns raw bytes
    expect(contentTypes(op("/api/attachments/{id}", "get").responses!["200"])).toEqual([
      "application/octet-stream",
    ]);
    // chunk upload PUT carries raw bytes
    expect(contentTypes(op("/api/attachments/sessions/{uploadId}/{n}", "put").requestBody)).toEqual(
      ["application/octet-stream"],
    );
    // realtime is an SSE stream
    expect(contentTypes(op("/api/realtime/submissions/{id}", "get").responses!["200"])).toEqual([
      "text/event-stream",
    ]);
  });

  it("preserves the upload token surface and marks health public", () => {
    // init keeps [session, bearer] from the prior JSDoc (intentional target).
    expect(schemeNames(op("/api/attachments/init", "post"))).toEqual(["bearer", "session"]);
    // the rest of the upload + attachment surface is session-only.
    expect(schemeNames(op("/api/attachments", "get"))).toEqual(["session"]);
    expect(schemeNames(op("/api/attachments/sessions/{uploadId}/complete", "post"))).toEqual([
      "session",
    ]);
    // health is public.
    expect(schemeNames(op("/api/health", "get"))).toEqual([]);
    expect(op("/api/health", "get").responses).toHaveProperty("503");
  });
});
