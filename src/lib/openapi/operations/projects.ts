/**
 * Code-defined OpenAPI for the projects cluster (Phase B B3) — the
 * project resource plus its completion rollup, property find-or-create, and
 * the access-point / pipe id-suggestion endpoints.
 *
 * Responses come from the Phase-A project contracts; CreateProject /
 * UpdateProject request bodies reference the components already registered in
 * openapi.ts. The properties body is route-local (no shared component), so its
 * shape is inlined from the route's zod schema.
 *
 * Security: only `POST /api/projects` deliberately admits service tokens
 * (`canSubmit` → bearer). Every other handler is session-only — PATCH/DELETE
 * gate on isPmPlus/isAdmin, completion has an explicit `source === "session"`
 * check, and the rest gate on bare `getApiContext` (token access there is the
 * bypass targeted for removal, so the contract stays session-only).
 */

import {
  projectListResponseSchema,
  projectResponseSchema,
  projectSummarySchema,
  projectCompletionResponseSchema,
  propertyResponseSchema,
  projectPropertiesResponseSchema,
  idSuggestionsResponseSchema,
} from "../../schemas/project";
import { json, ref, errRef, jsonContent, session, sessionOrBearer, pathParam } from "../builders";

const idParam = pathParam("id");
const e400 = errRef("BadRequest");
const e401 = errRef("Unauthorized");
const e403 = errRef("Forbidden");
const e404 = errRef("NotFound");

export const projectSchemaComponents: Record<string, unknown> = {
  ProjectList: json(projectListResponseSchema),
  ProjectResponse: json(projectResponseSchema),
  ProjectSummary: json(projectSummarySchema),
  ProjectCompletion: json(projectCompletionResponseSchema),
  Property: json(propertyResponseSchema),
  ProjectProperties: json(projectPropertiesResponseSchema),
  IdSuggestions: json(idSuggestionsResponseSchema),
};

export const projectPaths: Record<string, Record<string, unknown>> = {
  "/api/projects": {
    get: {
      tags: ["Projects"],
      summary: "Search projects by name",
      security: session,
      parameters: [{ in: "query", name: "q", schema: { type: "string" } }],
      responses: {
        200: { description: "Matching project options", ...jsonContent(ref("ProjectList")) },
        401: e401,
        403: e403,
      },
    },
    post: {
      tags: ["Projects"],
      summary: "Create a project",
      description: "Operator+ or service token (`canSubmit`).",
      security: sessionOrBearer,
      requestBody: { required: true, ...jsonContent(ref("CreateProject")) },
      responses: {
        201: { description: "Created project", ...jsonContent(ref("ProjectResponse")) },
        400: e400,
        401: e401,
        403: e403,
      },
    },
  },
  "/api/projects/{id}": {
    get: {
      tags: ["Projects"],
      summary: "Get a project by id",
      security: session,
      parameters: [idParam],
      responses: {
        200: { description: "Project summary", ...jsonContent(ref("ProjectSummary")) },
        401: e401,
        403: e403,
        404: e404,
      },
    },
    patch: {
      tags: ["Projects"],
      summary: "Update a project",
      description: "PM+ only.",
      security: session,
      parameters: [idParam],
      requestBody: { required: true, ...jsonContent(ref("UpdateProject")) },
      responses: {
        200: { description: "Updated project", ...jsonContent(ref("ProjectResponse")) },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
      },
    },
    delete: {
      tags: ["Projects"],
      summary: "Delete a project",
      description: "Admin only.",
      security: session,
      parameters: [idParam],
      responses: {
        204: { description: "Project deleted (no content)" },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/projects/{id}/completion": {
    get: {
      tags: ["Projects"],
      summary: "Get project completion and pace",
      description: "Session-only (PM dashboard surface).",
      security: session,
      parameters: [idParam],
      responses: {
        200: { description: "Completion + pace", ...jsonContent(ref("ProjectCompletion")) },
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/projects/{id}/properties": {
    get: {
      tags: ["Projects"],
      summary: "List every resolved Property in the project",
      description:
        "Hydrates the client project-property cache: display source for propertyId-only form state and the local-first address index that avoids Google round-trips for known addresses.",
      security: session,
      parameters: [idParam],
      responses: {
        200: { description: "Project properties", ...jsonContent(ref("ProjectProperties")) },
        401: e401,
        403: e403,
        404: e404,
      },
    },
    post: {
      tags: ["Projects"],
      summary: "Find-or-create a Property for an address pick",
      description:
        "Idempotent on (projectId, placeId-or-address). Caches Google-resolved coordinates.",
      security: session,
      parameters: [idParam],
      requestBody: {
        required: true,
        ...jsonContent({
          type: "object",
          required: ["houseNumber", "streetName", "latitude", "longitude"],
          properties: {
            houseNumber: { type: "string" },
            streetName: { type: "string" },
            placeId: { type: "string", nullable: true },
            latitude: { type: "number" },
            longitude: { type: "number" },
          },
        }),
      },
      responses: {
        200: { description: "Property (found or created)", ...jsonContent(ref("Property")) },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/projects/{id}/access-point-ids": {
    get: {
      tags: ["Projects"],
      summary: "List used access point IDs for a project",
      security: session,
      parameters: [
        idParam,
        { in: "query", name: "type", required: true, schema: { type: "string" } },
        { in: "query", name: "pipeSystem", schema: { type: "string" } },
        { in: "query", name: "propertyId", schema: { type: "integer" } },
      ],
      responses: {
        200: {
          description: "Used access-point id suggestions",
          ...jsonContent(ref("IdSuggestions")),
        },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/projects/{id}/pipe-ids": {
    get: {
      tags: ["Projects"],
      summary: "List used pipe identifiers (lateralId / branchId) at an address",
      security: session,
      parameters: [
        idParam,
        { in: "query", name: "pipe", required: true, schema: { type: "string" } },
        { in: "query", name: "pipeSystem", schema: { type: "string" } },
        { in: "query", name: "propertyId", required: true, schema: { type: "integer" } },
      ],
      responses: {
        200: { description: "Used pipe id suggestions", ...jsonContent(ref("IdSuggestions")) },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
};
