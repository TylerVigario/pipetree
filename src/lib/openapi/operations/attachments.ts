/**
 * Code-defined OpenAPI for the attachments + resumable-upload cluster (Phase B
 * B3c) — attachment CRUD plus the chunked-upload protocol (init → PUT
 * chunks → complete, with a resume probe + cancel).
 *
 * Security is preserved verbatim from the prior JSDoc rather than re-derived:
 * the upload surface's service-token story is an intentional spec-ahead-of-code
 * target (api-conventions.md lists uploads as token-accepting; the code
 * currently gates session-only) and is explicitly not a drift to "fix" here.
 * So `init` keeps `[session, bearer]` and the rest keep `session` — exactly as
 * documented before. The pre-existing init-vs-rest inconsistency is left as-is.
 *
 * Request bodies: UploadInit (registered here); chunk PUT carries raw bytes.
 * The serve GET returns binary (image or PDF), not JSON.
 */

import {
  uploadInitSchema,
  uploadInitResponseSchema,
  uploadSessionStatusSchema,
} from "../../schemas/upload-init";
import {
  attachmentReadSchema,
  attachmentListResponseSchema,
} from "../../submissions/entries/read-schemas";
import { json, ref, errRef, jsonContent, session, sessionOrBearer, pathParam } from "../builders";

const idParam = pathParam("id");
const uploadIdParam = {
  in: "path",
  name: "uploadId",
  required: true,
  schema: { type: "string", format: "uuid" },
};
const nParam = pathParam("n");

const e400 = errRef("BadRequest");
const e401 = errRef("Unauthorized");
const e403 = errRef("Forbidden");
const e404 = errRef("NotFound");
const e409 = errRef("Conflict");

const binary = {
  content: { "application/octet-stream": { schema: { type: "string", format: "binary" } } },
};

export const attachmentSchemaComponents: Record<string, unknown> = {
  AttachmentList: json(attachmentListResponseSchema),
  AttachmentRead: json(attachmentReadSchema),
  UploadInit: json(uploadInitSchema),
  UploadInitResponse: json(uploadInitResponseSchema),
  UploadSessionStatus: json(uploadSessionStatusSchema),
};

export const attachmentPaths: Record<string, Record<string, unknown>> = {
  "/api/attachments": {
    get: {
      tags: ["Attachments"],
      summary: "List attachments by scope",
      description: "Scoped to a submission or an entry; access via canAccessSubmission.",
      security: session,
      parameters: [
        { in: "query", name: "submissionId", schema: { type: "integer" } },
        { in: "query", name: "entryId", schema: { type: "integer" } },
      ],
      responses: {
        200: { description: "Attachments in scope", ...jsonContent(ref("AttachmentList")) },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/attachments/{id}": {
    get: {
      tags: ["Attachments"],
      summary: "Serve attachment bytes",
      description: "Returns the raw file (image or PDF) with content-type + caching headers.",
      security: session,
      parameters: [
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
        401: e401,
        403: e403,
        404: e404,
        500: { description: "File missing on disk or unreadable" },
      },
    },
    delete: {
      tags: ["Attachments"],
      summary: "Hard-delete an attachment",
      description: "Session-only. Removes the row + the on-disk blob.",
      security: session,
      parameters: [idParam],
      responses: {
        204: { description: "Attachment deleted (no content)" },
        401: e401,
        403: e403,
        404: e404,
        500: { description: "Blob deletion failed" },
      },
    },
  },
  "/api/attachments/init": {
    post: {
      tags: ["Uploads"],
      summary: "Open a resumable-upload session",
      description: "Negotiates chunk size + session id for the chunked-upload protocol.",
      // Preserved from prior JSDoc: the upload token surface is an intentional
      // spec-ahead-of-code target (see module header).
      security: sessionOrBearer,
      requestBody: { required: true, ...jsonContent(ref("UploadInit")) },
      responses: {
        201: { description: "Upload session opened", ...jsonContent(ref("UploadInitResponse")) },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
      },
    },
  },
  "/api/attachments/sessions/{uploadId}": {
    get: {
      tags: ["Uploads"],
      summary: "Resume probe for a chunked upload session",
      description: "Reports which chunk indices have landed, for resume.",
      security: session,
      parameters: [uploadIdParam],
      responses: {
        200: { description: "Session status", ...jsonContent(ref("UploadSessionStatus")) },
        401: e401,
        403: e403,
        404: e404,
        409: e409,
        410: { description: "Upload session expired or already finalized" },
      },
    },
    delete: {
      tags: ["Uploads"],
      summary: "Cancel a chunked upload session",
      security: session,
      parameters: [uploadIdParam],
      responses: {
        204: { description: "Session cancelled (no content)" },
        401: e401,
        403: e403,
      },
    },
  },
  "/api/attachments/sessions/{uploadId}/{n}": {
    put: {
      tags: ["Uploads"],
      summary: "Upload chunk n of a resumable upload session",
      description: "Idempotent PUT of chunk n's raw bytes to a fixed URL.",
      security: session,
      parameters: [uploadIdParam, nParam],
      requestBody: { required: true, ...binary },
      responses: {
        204: { description: "Chunk stored (no content)" },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
        409: e409,
        413: { description: "Chunk exceeds the negotiated chunk size" },
      },
    },
  },
  "/api/attachments/sessions/{uploadId}/complete": {
    post: {
      tags: ["Uploads"],
      summary: "Finalize a chunked upload into an Attachment",
      description:
        "Assembles the chunks, validates, and creates the Attachment record. " +
        "The body is an OPTIONAL diagnostics payload — the page-side client ships its " +
        "end-to-end trace (persisted as UploadTrace, rendered by `pipetree uploads:trace`); " +
        "absent or invalid bodies are silently dropped, never a 4xx.",
      security: session,
      parameters: [uploadIdParam],
      requestBody: {
        required: false,
        content: {
          "application/json": {
            schema: {
              // No `required` — the server drops invalid/partial
              // bodies silently rather than 4xx-ing (finalize is not
              // hostage to diagnostics), so the contract must not
              // promise stricter validation than the handler does.
              type: "object",
              properties: {
                clientTrace: {
                  type: "array",
                  maxItems: 80,
                  items: {
                    type: "object",
                    required: ["t", "e"],
                    properties: {
                      t: { type: "integer", description: "epoch ms" },
                      e: { type: "string", maxLength: 64 },
                      d: { type: "object", additionalProperties: true },
                    },
                  },
                },
              },
            },
          },
        },
      },
      responses: {
        201: { description: "Attachment created", ...jsonContent(ref("AttachmentRead")) },
        400: e400,
        401: e401,
        403: e403,
        404: e404,
        409: e409,
        410: { description: "Upload session expired" },
      },
    },
  },
};
