/**
 * Code-defined OpenAPI for the platform/account cluster (Phase B B3b) —
 * service tokens (admin), application settings (admin), and the current-user
 * profile + session management.
 *
 * All session-only: service tokens + settings gate on isAdmin; profile +
 * session-revoke gate on an explicit `source === "session"` + own-userId check.
 *
 * Request bodies reference CreateServiceToken / UpdateSettings / UpdateProfile
 * (registered in openapi.ts).
 */

import {
  serviceTokenListResponseSchema,
  serviceTokenCreatedSchema,
} from "../../schemas/service-token";
import { settingsResponseSchema } from "../../schemas/settings";
import { profileResponseSchema } from "../../schemas/profile";
import { json, ref, errRef, jsonContent, session, pathParam } from "../builders";

const idParam = pathParam("id");
const e400 = errRef("BadRequest");
const e401 = errRef("Unauthorized");
const e403 = errRef("Forbidden");
const e404 = errRef("NotFound");

export const platformSchemaComponents: Record<string, unknown> = {
  ServiceTokenList: json(serviceTokenListResponseSchema),
  ServiceTokenCreated: json(serviceTokenCreatedSchema),
  SettingsResponse: json(settingsResponseSchema),
  ProfileResponse: json(profileResponseSchema),
};

export const platformPaths: Record<string, Record<string, unknown>> = {
  "/api/service-tokens": {
    get: {
      tags: ["Service Tokens"],
      summary: "List all service tokens",
      description: "Admin only. Never returns the raw token value.",
      security: session,
      responses: {
        200: { description: "Service token summaries", ...jsonContent(ref("ServiceTokenList")) },
        401: e401,
        403: e403,
      },
    },
    post: {
      tags: ["Service Tokens"],
      summary: "Create a service token",
      description: "Admin only. The raw token value is returned once, on create.",
      security: session,
      requestBody: { required: true, ...jsonContent(ref("CreateServiceToken")) },
      responses: {
        201: {
          description: "Created token (with raw value)",
          ...jsonContent(ref("ServiceTokenCreated")),
        },
        400: e400,
        401: e401,
        403: e403,
      },
    },
  },
  "/api/service-tokens/{id}": {
    delete: {
      tags: ["Service Tokens"],
      summary: "Revoke a service token",
      description: "Admin only.",
      security: session,
      parameters: [idParam],
      responses: {
        204: { description: "Token revoked (no content)" },
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/settings": {
    get: {
      tags: ["Settings"],
      summary: "Get all settings",
      description: "Admin only.",
      security: session,
      responses: {
        200: { description: "Settings", ...jsonContent(ref("SettingsResponse")) },
        401: e401,
        403: e403,
      },
    },
    patch: {
      tags: ["Settings"],
      summary: "Update settings",
      description: "Admin only.",
      security: session,
      requestBody: { required: true, ...jsonContent(ref("UpdateSettings")) },
      responses: {
        200: { description: "Updated settings", ...jsonContent(ref("SettingsResponse")) },
        400: e400,
        401: e401,
        403: e403,
      },
    },
  },
  "/api/profile": {
    get: {
      tags: ["Profile"],
      summary: "Get the current user's profile",
      security: session,
      responses: {
        200: { description: "Profile", ...jsonContent(ref("ProfileResponse")) },
        401: e401,
        403: e403,
        404: e404,
      },
    },
    patch: {
      tags: ["Profile"],
      summary: "Update the current user's profile",
      security: session,
      requestBody: { required: true, ...jsonContent(ref("UpdateProfile")) },
      responses: {
        200: { description: "Updated profile", ...jsonContent(ref("ProfileResponse")) },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/profile/sessions/{id}": {
    delete: {
      tags: ["Profile"],
      summary: "Revoke a session",
      description: "Revokes one of the current user's own sessions.",
      security: session,
      parameters: [idParam],
      responses: {
        204: { description: "Session revoked (no content)" },
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
};
