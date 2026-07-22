/**
 * Code-defined OpenAPI for the public auth endpoints (Phase B B3b) —
 * invite acceptance and the password-reset request/accept flow.
 *
 * These are unauthenticated (token-in-body, not a session/bearer credential),
 * so each declares `security: []` to mark itself public. The accept endpoints
 * are rate-limited (429); request always 200s (it doesn't leak whether the
 * email exists).
 *
 * Request bodies reference InviteAccept / ResetAccept / ResetRequest
 * (registered in openapi.ts).
 */

import { authAcceptResponseSchema, passwordResetRequestResponseSchema } from "../../schemas/auth";
import { json, ref, errRef, jsonContent } from "../builders";

const e400 = errRef("BadRequest");
const e429 = errRef("TooManyRequests");
const publicEndpoint: never[] = [];

export const authSchemaComponents: Record<string, unknown> = {
  AuthAccept: json(authAcceptResponseSchema),
  PasswordResetRequest: json(passwordResetRequestResponseSchema),
};

export const authPaths: Record<string, Record<string, unknown>> = {
  "/api/invites/accept": {
    post: {
      tags: ["Auth"],
      summary: "Accept an invite and set password",
      description: "Public. Validates the invite token in the body, then sets the password.",
      security: publicEndpoint,
      requestBody: { required: true, ...jsonContent(ref("InviteAccept")) },
      responses: {
        200: { description: "Invite accepted", ...jsonContent(ref("AuthAccept")) },
        400: e400,
        429: e429,
      },
    },
  },
  "/api/password-reset/request": {
    post: {
      tags: ["Auth"],
      summary: "Request a password reset",
      description: "Public. Always 200 (never reveals whether the account exists).",
      security: publicEndpoint,
      requestBody: { required: true, ...jsonContent(ref("ResetRequest")) },
      responses: {
        200: { description: "Reset requested", ...jsonContent(ref("PasswordResetRequest")) },
        400: e400,
      },
    },
  },
  "/api/password-reset/accept": {
    post: {
      tags: ["Auth"],
      summary: "Accept a password reset",
      description: "Public. Validates the reset token in the body, then sets the new password.",
      security: publicEndpoint,
      requestBody: { required: true, ...jsonContent(ref("ResetAccept")) },
      responses: {
        200: { description: "Password reset", ...jsonContent(ref("AuthAccept")) },
        400: e400,
        429: e429,
      },
    },
  },
};
