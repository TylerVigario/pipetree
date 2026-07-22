/**
 * Generate the OpenAPI spec from the Zod contracts (Phase B).
 *
 * The spec is assembled entirely in code: request-body components come from the
 * Zod request schemas below, and the operations + response components come from
 * the code-defined fragments in `openapi/` (`code-spec.ts` aggregates the
 * bespoke per-cluster modules + the generated entry-factory operations). No
 * `@openapi` JSDoc, no `swagger-jsdoc`, no filesystem scan — the whole spec is
 * a pure function of the source.
 *
 * Imported by the API docs page and the CLI generation script.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

// OpenAPI docs are developer-facing (the operator's end-users never
// see them). The title stays the codebase identity "Pipetree" — not
// per-deployment-branded — so the spec can be generated at build
// time without a DB connection.

const pkg = JSON.parse(readFileSync(resolve(process.cwd(), "package.json"), "utf8")) as {
  version: string;
};

import { createTruckSchema, updateTruckSchema } from "./schemas/truck";
import { createClientSchema, updateClientSchema } from "./schemas/client";
import { createServiceTokenSchema } from "./schemas/service-token";
import { updateSettingsSchema } from "./schemas/settings";
import { createUserSchema, updateUserSchema } from "./schemas/user";
import { updateProfileSchema } from "./schemas/profile";
import { createProjectSchema, updateProjectSchema } from "./schemas/project";
import { createSubmissionSchema, patchSubmissionSchema } from "./schemas/submission";
import { createDraftSchema, patchDraftSchema } from "./schemas/draft";
import { verifySchema, qcSchema, tapObligationSchema } from "./schemas/entry-actions";
import { inviteAcceptSchema, resetRequestSchema, resetAcceptSchema } from "./schemas/auth";
import { codePaths, codeSchemaComponents } from "./openapi/code-spec";

function toJsonSchema(schema: z.ZodType) {
  const js = z.toJSONSchema(schema, { unrepresentable: "any" }) as Record<string, unknown>;
  delete js["$schema"];
  return js;
}

// Request-body components, derived from the Zod request schemas. The operation
// modules reference these by name (e.g. `ref("CreateTruck")`); response
// components live alongside their operations in `openapi/` and arrive via
// `codeSchemaComponents`.
const schemaComponents: Record<string, unknown> = {
  CreateTruck: toJsonSchema(createTruckSchema),
  UpdateTruck: toJsonSchema(updateTruckSchema),
  CreateClient: toJsonSchema(createClientSchema),
  UpdateClient: toJsonSchema(updateClientSchema),
  CreateServiceToken: toJsonSchema(createServiceTokenSchema),
  UpdateSettings: toJsonSchema(updateSettingsSchema),
  CreateUser: toJsonSchema(createUserSchema),
  UpdateUser: toJsonSchema(updateUserSchema),
  UpdateProfile: toJsonSchema(updateProfileSchema),
  CreateProject: toJsonSchema(createProjectSchema),
  UpdateProject: toJsonSchema(updateProjectSchema),
  CreateSubmission: toJsonSchema(createSubmissionSchema),
  PatchSubmission: toJsonSchema(patchSubmissionSchema),
  CreateDraft: toJsonSchema(createDraftSchema),
  PatchDraft: toJsonSchema(patchDraftSchema),
  Verify: toJsonSchema(verifySchema),
  QcReview: toJsonSchema(qcSchema),
  TapObligation: toJsonSchema(tapObligationSchema),
  InviteAccept: toJsonSchema(inviteAcceptSchema),
  ResetRequest: toJsonSchema(resetRequestSchema),
  ResetAccept: toJsonSchema(resetAcceptSchema),
};

export function generateOpenAPISpec(): Record<string, unknown> {
  return {
    openapi: "3.1.0",
    info: {
      title: "Pipetree API",
      version: pkg.version,
      description:
        "Operations platform for crossbore CCTV pipe inspection. " +
        "Operators enter typed inspection data in the field. The system " +
        "derives a live infrastructure graph from those entries. PMs " +
        "resolve problems inline on that graph.",
    },
    servers: [
      {
        url: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
        description: process.env.BETTER_AUTH_URL ? "Production" : "Development",
      },
    ],
    components: {
      securitySchemes: {
        session: {
          type: "apiKey",
          in: "cookie",
          name: "better-auth.session_token",
          description: "Session cookie from better-auth sign-in",
        },
        bearer: {
          type: "http",
          scheme: "bearer",
          description: "Service token (vst_...)",
        },
      },
      schemas: {
        ...schemaComponents,
        // Response-schema components for the code-defined operations
        // (Phase B). Derived from the Phase-A zod contracts.
        ...codeSchemaComponents,
        // Problem Details (RFC 9457) — the shape every error response uses.
        // See `src/lib/api-error.ts` and `docs/platform/api-conventions.md`.
        ProblemDetails: {
          type: "object",
          required: ["type", "title", "status"],
          properties: {
            type: { type: "string", description: "Relative URI identifying the error class" },
            title: { type: "string" },
            status: { type: "integer" },
            detail: { type: "string" },
            errors: {
              type: "array",
              description: "Per-field validation issues (only on 400 from Zod)",
              items: {
                type: "object",
                required: ["field", "message"],
                properties: {
                  field: { type: "string" },
                  message: { type: "string" },
                },
              },
            },
          },
        },
      },
      responses: {
        BadRequest: {
          description: "Validation error",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ProblemDetails" },
            },
          },
        },
        Unauthorized: {
          description: "Not authenticated",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ProblemDetails" },
            },
          },
        },
        Forbidden: {
          description: "Insufficient permissions",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ProblemDetails" },
            },
          },
        },
        NotFound: {
          description: "Resource not found",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ProblemDetails" },
            },
          },
        },
        Conflict: {
          description: "Conflict (duplicate, state violation)",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ProblemDetails" },
            },
          },
        },
        TooManyRequests: {
          description: "Rate limited — retry after the Retry-After interval",
          content: {
            "application/json": {
              schema: { $ref: "#/components/schemas/ProblemDetails" },
            },
          },
        },
        // Field-level optimistic-lock conflict (patches.ts →
        // fieldConflictResponse). Returned by the field-level PATCH endpoints
        // (submission header, draft, every typed entry) when a patch's `from`
        // no longer matches the current row. The body is ProblemDetails plus
        // the conflicting fields and the full current snapshot, so the client
        // can re-base its edits.
        FieldConflict: {
          description: "Field-level edit conflict (optimistic-lock)",
          content: {
            "application/json": {
              schema: {
                allOf: [
                  { $ref: "#/components/schemas/ProblemDetails" },
                  {
                    type: "object",
                    required: ["conflicts", "current"],
                    properties: {
                      conflicts: {
                        type: "array",
                        items: {
                          type: "object",
                          required: ["field", "clientFrom", "serverNow"],
                          properties: {
                            field: { type: "string" },
                            clientFrom: { description: "Value the client started editing from" },
                            serverNow: { description: "Current server value" },
                          },
                        },
                      },
                      current: {
                        type: "object",
                        additionalProperties: true,
                        description: "Full current field snapshot for re-basing",
                      },
                    },
                  },
                ],
              },
            },
          },
        },
        // The typed-entry POSTs return 410 when `fromDraftId` points at a draft
        // another device already finalized (entry-routes.ts →
        // draftFinalizedResponse). The body is ProblemDetails plus the id the
        // draft finalized into, so a still-editing client can redirect.
        DraftGone: {
          description: "Draft already finalized by another device",
          content: {
            "application/json": {
              schema: {
                allOf: [
                  { $ref: "#/components/schemas/ProblemDetails" },
                  {
                    type: "object",
                    required: ["finalizedEntryId"],
                    properties: {
                      finalizedEntryId: {
                        type: "integer",
                        nullable: true,
                        description: "Id of the entry the draft finalized into, if known",
                      },
                    },
                  },
                ],
              },
            },
          },
        },
      },
    },
    tags: [
      { name: "Auth", description: "Public authentication endpoints" },
      { name: "Users", description: "User management (admin/PM)" },
      { name: "Profile", description: "Current user profile and sessions" },
      { name: "Submissions", description: "Daily inspection logs" },
      { name: "Entries", description: "Inspection entries within a submission" },
      { name: "Drafts", description: "In-progress draft entries" },
      { name: "Taps", description: "Tap obligation level management" },
      {
        name: "Attachments",
        description:
          "Files attached to a submission, entry, or draft — CRUD on finalized records. " +
          "Wire-level upload protocol is under the Uploads tag.",
      },
      {
        name: "Uploads",
        description:
          "Resumable chunked upload protocol that produces Attachment records. " +
          "Init → PUT chunks → complete; see docs/platform/resumable-uploads.md.",
      },
      { name: "Realtime", description: "Server-sent event streams for live UI updates" },
      { name: "Projects", description: "Project management" },
      { name: "Trucks", description: "Truck/vehicle management" },
      { name: "Clients", description: "Client management" },
      { name: "Service Tokens", description: "API authentication tokens" },
      { name: "Settings", description: "Admin application settings" },
      { name: "Places", description: "Google Maps/Places API proxy" },
      { name: "Health", description: "Liveness + readiness probe" },
      { name: "Branding", description: "Public brand assets (logo)" },
      {
        name: "Share links",
        description:
          "Public read-only capability URLs for a submission — mint/list/revoke (session) " +
          "plus the anonymous share-scoped byte route; see docs/platform/share-links.md.",
      },
    ],
    paths: codePaths,
  };
}
