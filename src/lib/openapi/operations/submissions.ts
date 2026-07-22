/**
 * Code-defined OpenAPI for the submissions cluster (Phase B B3) — the
 * submission resource, its lifecycle actions, collaborators, and drafts.
 *
 * Request bodies reference the create/patch components already registered in
 * openapi.ts (CreateSubmission, PatchSubmission, CreateDraft, PatchDraft);
 * responses come from the Phase-A submission/draft contracts. The two
 * route-local request shapes (add-collaborator, reorder) are inlined verbatim
 * from the prior JSDoc — they have no shared zod component to reference.
 *
 * Security per the convention (builders.ts): every handler identifies via
 * `getApiContext` (token-capable), so the resource guard decides — `canSubmit`
 * and the `canAccessSubmission` family deliberately admit service tokens
 * (bearer), while `canAccessOwn` (collaborators) is session-enforcing.
 *
 * Response status sets are preserved exactly from the prior JSDoc. The draft
 * PATCH/DELETE 410 reuses the DraftGone response (defined in openapi.ts) — the
 * handler returns the same `draftFinalizedResponse` as the entry POSTs.
 */

import {
  submissionListResponseSchema,
  submissionHeaderResponseSchema,
  submissionDetailResponseSchema,
  submissionChangesResponseSchema,
} from "../../schemas/submission";
import { draftScalarResponseSchema } from "../../schemas/draft";
import { json, ref, errRef, jsonContent, session, sessionOrBearer, pathParam } from "../builders";

const idParam = pathParam("id");
const draftIdParam = pathParam("draftId");
const userIdParam = pathParam("userId");

export const submissionSchemaComponents: Record<string, unknown> = {
  SubmissionList: json(submissionListResponseSchema),
  SubmissionHeader: json(submissionHeaderResponseSchema),
  SubmissionDetail: json(submissionDetailResponseSchema),
  SubmissionChanges: json(submissionChangesResponseSchema),
  DraftScalar: json(draftScalarResponseSchema),
};

const e400 = errRef("BadRequest");
const e401 = errRef("Unauthorized");
const e403 = errRef("Forbidden");
const e404 = errRef("NotFound");
const e409 = errRef("Conflict");
const fieldConflict = errRef("FieldConflict");
const draftGone = errRef("DraftGone");
/** The resource-op error trio present on every {id}-scoped handler. */
const authErrors = { 401: e401, 403: e403, 404: e404 };

/** Lifecycle action POSTs with no request body: bodyless, 204, state-guarded
 *  (409). `canAccessSubmission` → bearer. submit() differs (it adds a 400 from
 *  its server-side validation gates — still bodyless), so it's authored
 *  separately below. */
const lifecycleAction = (summary: string, description: string) => ({
  post: {
    tags: ["Submissions"],
    summary,
    description,
    security: sessionOrBearer,
    parameters: [idParam],
    responses: {
      204: { description: `${summary} (no content)` },
      ...authErrors,
      409: e409,
    },
  },
});

export const submissionPaths: Record<string, Record<string, unknown>> = {
  "/api/submissions": {
    get: {
      tags: ["Submissions"],
      summary: "List submissions",
      description:
        "Auth-scoped: a session PM+ sees all; a session operator sees own + collaborated; " +
        "a service token operates on the operator named by `operatorInitials`.",
      security: sessionOrBearer,
      parameters: [
        { in: "query", name: "status", schema: { type: "string" } },
        { in: "query", name: "projectId", schema: { type: "integer" } },
        { in: "query", name: "operatorInitials", schema: { type: "string" } },
        {
          in: "query",
          name: "operatorIds",
          schema: { type: "string" },
          description: "CSV of ints",
        },
        { in: "query", name: "dateFrom", schema: { type: "string", format: "date" } },
        { in: "query", name: "dateTo", schema: { type: "string", format: "date" } },
        { in: "query", name: "limit", schema: { type: "integer" } },
        { in: "query", name: "offset", schema: { type: "integer" } },
        { in: "query", name: "sort", schema: { type: "string" } },
      ],
      responses: {
        200: { description: "Paginated submissions", ...jsonContent(ref("SubmissionList")) },
        400: e400,
        401: e401,
        // Service-token callers 404 when `operatorInitials` doesn't resolve.
        404: e404,
      },
    },
    post: {
      tags: ["Submissions"],
      summary: "Create a submission",
      description: "Operator+ or service token (`canSubmit`).",
      security: sessionOrBearer,
      requestBody: { required: true, ...jsonContent(ref("CreateSubmission")) },
      responses: {
        201: { description: "Created submission header", ...jsonContent(ref("SubmissionHeader")) },
        400: e400,
        ...authErrors,
        409: e409,
      },
    },
  },
  "/api/submissions/{id}": {
    get: {
      tags: ["Submissions"],
      summary: "Get a submission with all entries",
      security: sessionOrBearer,
      parameters: [idParam],
      responses: {
        200: { description: "Submission detail", ...jsonContent(ref("SubmissionDetail")) },
        ...authErrors,
      },
    },
    patch: {
      tags: ["Submissions"],
      summary: "Update submission header fields",
      description: "Owner, collaborator, or PM+. Changing `userId` (reassign) requires PM+.",
      security: sessionOrBearer,
      parameters: [idParam],
      requestBody: { required: true, ...jsonContent(ref("PatchSubmission")) },
      responses: {
        200: { description: "Updated submission header", ...jsonContent(ref("SubmissionHeader")) },
        400: e400,
        ...authErrors,
        409: fieldConflict,
      },
    },
    delete: {
      tags: ["Submissions"],
      summary: "Delete a draft submission",
      description: "Only a draft submission can be deleted; non-draft → 409.",
      security: sessionOrBearer,
      parameters: [idParam],
      responses: {
        204: { description: "Submission deleted (no content)" },
        ...authErrors,
        409: e409,
      },
    },
  },
  "/api/submissions/{id}/submit": {
    post: {
      tags: ["Submissions"],
      summary: "Finalize a submission",
      description: "Validates map + entries + drafts (400 on failure), then draft → submitted.",
      security: sessionOrBearer,
      parameters: [idParam],
      responses: {
        204: { description: "Submission finalized (no content)" },
        400: e400,
        ...authErrors,
        409: e409,
      },
    },
  },
  "/api/submissions/{id}/lock": lifecycleAction(
    "Lock a submitted submission",
    "PM gate against further operator edits; transitions submitted → locked.",
  ),
  "/api/submissions/{id}/unlock": lifecycleAction(
    "Unlock a submission",
    "Reverses a lock; transitions locked → submitted.",
  ),
  "/api/submissions/{id}/archive": lifecycleAction(
    "Archive a draft submission",
    "Soft-hides a draft submission from the active list.",
  ),
  "/api/submissions/{id}/unarchive": lifecycleAction(
    "Unarchive a submission",
    "Restores an archived submission to the active list.",
  ),
  "/api/submissions/{id}/changes": {
    get: {
      tags: ["Submissions"],
      summary: "Delta of entries / drafts / attachments changed since a cursor",
      description: "Powers the multi-device change-stream poll (use-change-stream.ts).",
      security: sessionOrBearer,
      parameters: [
        idParam,
        {
          in: "query",
          name: "since",
          required: true,
          schema: { type: "string", format: "date-time" },
        },
      ],
      responses: {
        200: { description: "Change delta", ...jsonContent(ref("SubmissionChanges")) },
        400: e400,
        ...authErrors,
      },
    },
  },
  "/api/submissions/{id}/entries/reorder": {
    patch: {
      tags: ["Submissions"],
      summary: "Bulk reorder entries",
      description:
        "Body `order` must be a complete permutation of the submission's entry ids — " +
        "no missing, foreign, or omitted ids. Partial reorders are rejected.",
      security: sessionOrBearer,
      parameters: [idParam],
      requestBody: {
        required: true,
        ...jsonContent({
          type: "object",
          required: ["order"],
          properties: { order: { type: "array", items: { type: "integer" } } },
        }),
      },
      responses: {
        204: { description: "Entries reordered (no content)" },
        400: e400,
        ...authErrors,
      },
    },
  },
  "/api/submissions/{id}/collaborators": {
    post: {
      tags: ["Submissions"],
      summary: "Add a collaborator to a submission",
      description: "Owner or PM+ (`canAccessOwn`). Session-only.",
      security: session,
      parameters: [idParam],
      requestBody: {
        required: true,
        ...jsonContent({
          type: "object",
          required: ["userId"],
          properties: { userId: { type: "integer" } },
        }),
      },
      responses: {
        204: { description: "Added (or already a collaborator)" },
        400: e400,
        ...authErrors,
      },
    },
  },
  "/api/submissions/{id}/collaborators/{userId}": {
    delete: {
      tags: ["Submissions"],
      summary: "Remove a collaborator from a submission",
      description: "Owner, the collaborator themselves, or PM+. Session-only.",
      security: session,
      parameters: [idParam, userIdParam],
      responses: {
        204: { description: "Removed (or was not a collaborator)" },
        ...authErrors,
      },
    },
  },
  // Drafts are session-only: each handler gates on `ctx.source !== "session"`
  // before the resource check, so service tokens are rejected outright.
  "/api/submissions/{id}/drafts": {
    post: {
      tags: ["Drafts"],
      summary: "Create a draft entry",
      security: session,
      parameters: [idParam],
      requestBody: { required: true, ...jsonContent(ref("CreateDraft")) },
      responses: {
        201: { description: "Created draft", ...jsonContent(ref("DraftScalar")) },
        400: e400,
        ...authErrors,
      },
    },
  },
  "/api/submissions/{id}/drafts/{draftId}": {
    patch: {
      tags: ["Drafts"],
      summary: "Save draft form state (auto-save)",
      description:
        "Field-level optimistic-locked patch; 410 if a peer already finalized the draft.",
      security: session,
      parameters: [idParam, draftIdParam],
      requestBody: { required: true, ...jsonContent(ref("PatchDraft")) },
      responses: {
        200: { description: "Updated draft", ...jsonContent(ref("DraftScalar")) },
        400: e400,
        ...authErrors,
        409: fieldConflict,
        410: draftGone,
      },
    },
    delete: {
      tags: ["Drafts"],
      summary: "Discard a draft",
      description: "Idempotent discard; 410 if the draft was already finalized into an entry.",
      security: session,
      parameters: [idParam, draftIdParam],
      responses: {
        204: { description: "Draft discarded (no content)" },
        ...authErrors,
        410: draftGone,
      },
    },
  },
};
