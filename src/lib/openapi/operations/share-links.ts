/**
 * Code-defined OpenAPI for the share-link cluster — mint/list/revoke
 * (session) plus the anonymous share-scoped byte route. The public
 * routes carry NO security requirement: the capability token in the
 * path IS the credential (docs/platform/share-links.md).
 */

import {
  shareLinkMintRequestSchema,
  shareLinkResponseSchema,
  shareLinkMintResponseSchema,
  shareLinkListResponseSchema,
} from "../../schemas/share-link";
import { json, ref, errRef, jsonContent, session, pathParam } from "../builders";

const idParam = pathParam("id");
const tokenParam = {
  in: "path",
  name: "token",
  required: true,
  schema: { type: "string", pattern: "^[0-9a-f]{64}$" },
  description: "Raw capability token from the minted share URL.",
};

const e400 = errRef("BadRequest");
const e401 = errRef("Unauthorized");
const e403 = errRef("Forbidden");
const e404 = errRef("NotFound");
const e429 = errRef("TooManyRequests");

const binary = {
  content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } },
};

export const shareLinkSchemaComponents: Record<string, unknown> = {
  ShareLinkMintRequest: json(shareLinkMintRequestSchema),
  ShareLink: json(shareLinkResponseSchema),
  ShareLinkMintResponse: json(shareLinkMintResponseSchema),
  ShareLinkList: json(shareLinkListResponseSchema),
};

export const shareLinkPaths: Record<string, Record<string, unknown>> = {
  "/api/submissions/{id}/share-links": {
    post: {
      tags: ["Share links"],
      summary: "Mint a share link",
      description:
        "Creates a public read-only capability URL for the submission. Owner / collaborator / " +
        "PM+ sessions only. Indefinite by default (lives until revoked); an explicit " +
        "`expiresInDays` (max 365) time-boxes it. The raw token appears in `path` exactly " +
        "once — it is never stored or echoed again. Audited as `share_link_created`.",
      security: session,
      parameters: [idParam],
      requestBody: {
        required: false,
        ...jsonContent(ref("ShareLinkMintRequest")),
      },
      responses: {
        201: { description: "Link minted", ...jsonContent(ref("ShareLinkMintResponse")) },
        401: e401,
        403: e403,
        404: e404,
      },
    },
    get: {
      tags: ["Share links"],
      summary: "List a submission's share links",
      description: "Sanitized rows (no token material), newest first.",
      security: session,
      parameters: [idParam],
      responses: {
        200: { description: "Share links", ...jsonContent(ref("ShareLinkList")) },
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/share-links/{id}": {
    delete: {
      tags: ["Share links"],
      summary: "Revoke a share link",
      description:
        "Sets `revokedAt`; the public URL stops resolving immediately. Idempotent — " +
        "re-revoking is a no-op 204. Audited as `share_link_revoked`.",
      security: session,
      parameters: [idParam],
      responses: {
        204: { description: "Revoked (or already revoked)" },
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/share/{token}/attachments/{id}": {
    get: {
      tags: ["Share links"],
      summary: "Serve attachment bytes via a share token (public)",
      description:
        "Anonymous counterpart of `GET /api/attachments/{id}`, authorized by the capability " +
        "token for exactly the attachments of its submission. Unknown/revoked/expired tokens, " +
        "cross-submission ids, and draft-scoped attachments are all 404 — indistinguishable. " +
        "Rate-limited per IP.",
      security: [],
      parameters: [
        tokenParam,
        idParam,
        {
          in: "query",
          name: "variant",
          schema: { type: "string", enum: ["opt", "thumb"] },
          description: "Required for image attachments; omit for PDFs (400 otherwise).",
        },
        {
          in: "query",
          name: "download",
          schema: { type: "string", enum: ["1"] },
          description: "`download=1` forces a Content-Disposition attachment.",
        },
      ],
      responses: {
        200: { description: "Attachment bytes", ...binary },
        400: e400,
        404: e404,
        429: e429,
      },
    },
  },
};
