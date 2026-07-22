/**
 * Code-defined OpenAPI for the users cluster (Phase B B3b) — user CRUD
 * plus the admin onboarding actions (availability check, invite resend,
 * admin-initiated password reset).
 *
 * Every endpoint is session-only: list/get gate on isPmPlus, and create /
 * update / delete / the admin actions gate on isAdmin behind an explicit
 * `source === "session"` check. No service-token surface here.
 *
 * Request bodies reference CreateUser / UpdateUser (registered in openapi.ts);
 * the action POSTs (invite resend, reset-password) take no body.
 */

import {
  userListResponseSchema,
  userResponseSchema,
  checkAvailabilityResponseSchema,
} from "../../schemas/user";
import { resetPasswordSentResponseSchema } from "../../schemas/auth";
import { json, ref, errRef, jsonContent, session, pathParam } from "../builders";

const idParam = pathParam("id");
const e400 = errRef("BadRequest");
const e401 = errRef("Unauthorized");
const e403 = errRef("Forbidden");
const e404 = errRef("NotFound");
const e409 = errRef("Conflict");

export const userSchemaComponents: Record<string, unknown> = {
  UserList: json(userListResponseSchema),
  UserResponse: json(userResponseSchema),
  CheckAvailability: json(checkAvailabilityResponseSchema),
  ResetPasswordSent: json(resetPasswordSentResponseSchema),
};

export const userPaths: Record<string, Record<string, unknown>> = {
  "/api/users": {
    get: {
      tags: ["Users"],
      summary: "List all users",
      description: "PM+ only.",
      security: session,
      responses: {
        200: { description: "All users", ...jsonContent(ref("UserList")) },
        401: e401,
        403: e403,
      },
    },
    post: {
      tags: ["Users"],
      summary: "Create a new user",
      description: "Admin only. Sends an onboarding invite.",
      security: session,
      requestBody: { required: true, ...jsonContent(ref("CreateUser")) },
      responses: {
        201: { description: "Created user", ...jsonContent(ref("UserResponse")) },
        400: e400,
        401: e401,
        403: e403,
        409: e409,
      },
    },
  },
  "/api/users/{id}": {
    get: {
      tags: ["Users"],
      summary: "Get a user by id",
      description: "PM+ only.",
      security: session,
      parameters: [idParam],
      responses: {
        200: { description: "User", ...jsonContent(ref("UserResponse")) },
        401: e401,
        403: e403,
        404: e404,
      },
    },
    patch: {
      tags: ["Users"],
      summary: "Update a user",
      description: "PM+ to edit; admin to edit privileged fields (role, active).",
      security: session,
      parameters: [idParam],
      requestBody: { required: true, ...jsonContent(ref("UpdateUser")) },
      responses: {
        200: { description: "Updated user", ...jsonContent(ref("UserResponse")) },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
        409: e409,
      },
    },
    delete: {
      tags: ["Users"],
      summary: "Delete a user",
      description: "Admin only.",
      security: session,
      parameters: [idParam],
      responses: {
        204: { description: "User deleted (no content)" },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/users/check-availability": {
    get: {
      tags: ["Users"],
      summary: "Check username / email / initials availability",
      description: "Admin only. Each provided field is checked independently.",
      security: session,
      parameters: [
        { in: "query", name: "username", schema: { type: "string" } },
        { in: "query", name: "email", schema: { type: "string" } },
        { in: "query", name: "initials", schema: { type: "string" } },
        { in: "query", name: "excludeUserId", schema: { type: "integer" } },
      ],
      responses: {
        200: { description: "Per-field availability", ...jsonContent(ref("CheckAvailability")) },
        401: e401,
        403: e403,
      },
    },
  },
  "/api/users/{id}/invite/resend": {
    post: {
      tags: ["Users"],
      summary: "Resend onboarding invite",
      description: "Admin only. No request body.",
      security: session,
      parameters: [idParam],
      responses: {
        204: { description: "Invite resent (no content)" },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/users/{id}/reset-password": {
    post: {
      tags: ["Users"],
      summary: "Admin-initiated password reset",
      description: "Admin only. Emails the user a reset link. No request body.",
      security: session,
      parameters: [idParam],
      responses: {
        200: { description: "Reset link sent", ...jsonContent(ref("ResetPasswordSent")) },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
};
