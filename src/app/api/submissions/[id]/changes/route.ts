/**
 * Delta endpoint for the submission editor's change stream — the
 * authoritative data source. Returns entries / drafts / attachments /
 * soft-deletes that have changed since the client's `since` cursor.
 * The SSE transport at /api/realtime/submissions/{id} does NOT carry
 * the delta payload; it broadcasts only `{ kind: "delta" }`
 * notifications, after which the client calls this endpoint for
 * actual data. Polling and SSE-triggered fetches use the same
 * endpoint and same wire shape.
 *
 * Specs:
 *   - docs/architecture/submission-editor-state.md § "Transport"
 *   - docs/entry/multi-device-editing.md § "Changes endpoint"
 *   - docs/platform/realtime.md (SSE notification trigger — not payload)
 */

import { Prisma } from "@generated/prisma/client";
import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessSubmission } from "@/lib/auth/guards";
import { badRequest, forbidden, notFound } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { loadSubmissionEntries } from "@/lib/submissions/entries/load";
import { EventAction, EventTargetType } from "@/lib/enum-metadata";
import { respond } from "@/lib/api/respond";
import { submissionChangesResponseSchema } from "@/lib/schemas/submission";

export const GET = withApiContext<{ id: string }>(
  policies.authenticated,
  async ({ request, ctx, params }) => {
    const submissionId = parseId(params.id);
    if (!submissionId) return notFound("Submission");

    const sinceParam = new URL(request.url).searchParams.get("since");
    if (!sinceParam) return badRequest("`since` query parameter is required");
    const since = new Date(sinceParam);
    if (Number.isNaN(since.getTime())) return badRequest("`since` is not a valid ISO timestamp");

    const submission = await prisma.submission.findUnique({
      where: { id: submissionId },
      select: { userId: true, collaborators: { select: { userId: true } } },
    });
    if (!submission) return notFound("Submission");
    if (!canAccessSubmission(ctx, submission)) return forbidden();

    // Snapshot `now` BEFORE running the queries. Using a single cursor
    // for both upsert + delete reads avoids a race where a row is
    // updated mid-query and we'd otherwise hand the client a `now`
    // that misses it. The client passes `now` back as `since` on the
    // next request; rows whose timestamp falls between this snapshot
    // and the next request's start are picked up there.
    const now = new Date();

    const [
      upsertedEntries,
      deletedEntryRows,
      upsertedDrafts,
      deletedDraftRows,
      upsertedAttachments,
      deletedAttachmentRows,
    ] = await Promise.all([
      // Entries — upserted via typed-child fan-out, scoped to
      // entry.updatedAt > since. Their ids surface via the `deleted`
      // channel below.
      loadSubmissionEntries(submissionId, { since }),

      // Entries deleted since `since` — post-sub-PR-10 entries are
      // hard-deleted, so the row is gone. Query the audit Event table
      // for `submission_entry_deleted` events targeting this submission's
      // entries; the deletion event's payload.before snapshot is a
      // typed-child read shape (per the `<type>ReadInclude` constants in
      // src/lib/submissions/entries/) where the base SubmissionEntry
      // row — including `submissionId` — is nested under `.entry`. So the
      // scope filter walks `payload.before.entry.submissionId`, NOT
      // `payload.before.submissionId`. Numeric JSONB scalars compare
      // directly to Prisma's number; no string coercion needed.
      prisma.event.findMany({
        where: {
          action: EventAction.submission_entry_deleted,
          targetType: EventTargetType.submission_entry,
          recordedAt: { gt: since },
          payload: {
            path: ["before", "entry", "submissionId"],
            equals: submissionId,
          },
        },
        select: { targetId: true },
      }),

      // Drafts — active drafts whose row touched after `since`. Same
      // include shape as the snapshot endpoint so the client can
      // dispatch `changesMerged` directly.
      prisma.draftEntry.findMany({
        where: { submissionId, removedAt: null, updatedAt: { gt: since } },
        orderBy: { sortOrder: "asc" },
        include: {
          attachments: {
            orderBy: [{ category: "asc" }, { createdAt: "asc" }, { id: "asc" }],
            include: { imageMetadata: true, pdfMetadata: true },
          },
        },
      }),

      prisma.draftEntry.findMany({
        where: { submissionId, removedAt: { gt: since } },
        select: { id: true },
      }),

      // Submission-scope attachments. Append-only — uploads carry
      // `createdAt`. Entry- and draft-scope attachment changes ride
      // nested in their parent (the parent's updatedAt bumps on
      // attachment write).
      prisma.attachment.findMany({
        where: {
          submissionId,
          entryId: null,
          draftId: null,
          createdAt: { gt: since },
        },
        orderBy: [{ category: "asc" }, { createdAt: "asc" }, { id: "asc" }],
        include: { imageMetadata: true, pdfMetadata: true },
      }),

      // Submission-scope attachments deleted since `since` —
      // attachments are hard-deleted, so the row is gone. Query the
      // audit Event table for `attachment_deleted` events on this
      // submission's submission-scope attachments. payload.before is
      // the full pre-delete attachment row (submissionId + entryId as
      // top-level fields). Filter on payload.before.submissionId for
      // scope, and on payload.before.entryId IS JSON-null to keep this
      // channel to submission-scope only (entry-scope attachment
      // deletes ride the parent entry's updatedAt bump). Draft-scope
      // deletes don't produce attachment_deleted events at all (drafts
      // are pre-finalize workspace).
      prisma.event.findMany({
        where: {
          action: EventAction.attachment_deleted,
          targetType: EventTargetType.attachment,
          recordedAt: { gt: since },
          AND: [
            { payload: { path: ["before", "submissionId"], equals: submissionId } },
            { payload: { path: ["before", "entryId"], equals: Prisma.JsonNull } },
          ],
        },
        select: { targetId: true },
      }),
    ]);

    return respond(submissionChangesResponseSchema, {
      entries: {
        upserted: upsertedEntries,
        deleted: deletedEntryRows.map((e) => e.targetId),
      },
      drafts: {
        upserted: upsertedDrafts,
        deleted: deletedDraftRows.map((d) => d.id),
      },
      attachments: {
        upserted: upsertedAttachments,
        deleted: deletedAttachmentRows.map((e) => e.targetId),
      },
      now: now.toISOString(),
    });
  },
);
