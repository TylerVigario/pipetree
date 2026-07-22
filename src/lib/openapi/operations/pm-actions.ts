/**
 * Code-defined OpenAPI for the PM-action endpoints (Phase B B3c) — the
 * per-entry PM verbs (accept, QC review, verify) and the mainline-tap
 * obligation update.
 *
 * All session-only: the entry actions run under `policies.pmOnly` (session +
 * PM role), and mainline-taps gates on `source === "session"` + isPmPlus.
 * Request bodies reference QcReview / Verify / TapObligation (registered in
 * openapi.ts); accept takes no body.
 */

import { qcResponseSchema, verifyResponseSchema } from "../../schemas/entry-actions";
import { mainlineTapResponseSchema } from "../../schemas/tap";
import { json, ref, errRef, jsonContent, session, pathParam } from "../builders";

const entryIdParam = pathParam("entryId");
const idParam = pathParam("id");
const e400 = errRef("BadRequest");
const e401 = errRef("Unauthorized");
const e403 = errRef("Forbidden");
const e404 = errRef("NotFound");

export const pmActionSchemaComponents: Record<string, unknown> = {
  QcResponse: json(qcResponseSchema),
  VerifyResponse: json(verifyResponseSchema),
  MainlineTapResponse: json(mainlineTapResponseSchema),
};

const pmErrors = { 400: e400, 401: e401, 403: e403, 404: e404 };

export const pmActionPaths: Record<string, Record<string, unknown>> = {
  "/api/entries/{entryId}/accept": {
    patch: {
      tags: ["Entries"],
      summary: "Accept an inspection entry",
      description: "PM+ only. Flips a questionable entry's resultCode to success (audited).",
      security: session,
      parameters: [entryIdParam],
      responses: {
        204: { description: "Entry accepted (no content)" },
        ...pmErrors,
      },
    },
  },
  "/api/entries/{entryId}/qc": {
    patch: {
      tags: ["Entries"],
      summary: "Set QC review status on an entry",
      description: "PM+ only.",
      security: session,
      parameters: [entryIdParam],
      requestBody: { required: true, ...jsonContent(ref("QcReview")) },
      responses: {
        200: { description: "Updated QC status", ...jsonContent(ref("QcResponse")) },
        ...pmErrors,
      },
    },
  },
  "/api/entries/{entryId}/verify": {
    patch: {
      tags: ["Entries"],
      summary: "Toggle a PM verification step",
      description: "PM+ only.",
      security: session,
      parameters: [entryIdParam],
      requestBody: { required: true, ...jsonContent(ref("Verify")) },
      responses: {
        200: { description: "Updated verification state", ...jsonContent(ref("VerifyResponse")) },
        ...pmErrors,
      },
    },
  },
  "/api/mainline-taps/{id}": {
    patch: {
      tags: ["Taps"],
      summary: "Update mainline tap obligation level",
      description: "PM+ only.",
      security: session,
      parameters: [idParam],
      requestBody: { required: true, ...jsonContent(ref("TapObligation")) },
      responses: {
        200: { description: "Updated tap", ...jsonContent(ref("MainlineTapResponse")) },
        ...pmErrors,
      },
    },
  },
};
