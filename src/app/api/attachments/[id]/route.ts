/**
 * Persisted-attachment hard-delete — removes the row and unlinks the
 * primary blob plus its `_opt`/`_thumb` image variants for a single
 * attachment regardless of whether it's submission-, entry-, or
 * draft-scoped. The `attachment_deleted` Event row carries the full
 * pre-delete snapshot (including filePath) under `payload.before` —
 * the audit trail survives the row's deletion because Event.targetId
 * is a plain integer with no FK (same durability guarantee that lets
 * `SubmissionEntry` hard-delete cleanly).
 *
 * Companion endpoints (see /api/attachments/route.ts for the full list):
 *   - GET /api/attachments?submissionId=… or ?entryId=…   — list
 *   - /api/attachments/sessions/{uploadId}/…              — upload protocol
 *
 * Specs:
 *   - docs/platform/attachments.md (data model + cross-scope delete semantics)
 *   - docs/platform/file-storage.md § "Delete"
 */

import { EventAction, EventTargetType } from "@/lib/enum-metadata";
import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessSubmission } from "@/lib/auth/guards";
import { apiError, forbidden, notFound } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { notifySubmissionChange } from "@/lib/realtime/notify";
import { serveAttachmentBytes } from "@/lib/files/serve-attachment";
import { unlinkWithVariants } from "@/lib/files/cleanup";

export const GET = withApiContext<{ id: string }>(
  policies.session,
  async ({ request, ctx, params }) => {
    const attachmentId = parseId(params.id);
    if (!attachmentId) return notFound("Attachment");

    const attachment = await prisma.attachment.findUnique({
      where: { id: attachmentId },
      select: {
        filePath: true,
        submission: { select: { userId: true, collaborators: { select: { userId: true } } } },
      },
    });
    if (!attachment) return notFound("Attachment");
    if (!canAccessSubmission(ctx, attachment.submission)) return forbidden();

    const { searchParams } = request.nextUrl;
    return serveAttachmentBytes(attachment.filePath, {
      variant: searchParams.get("variant"),
      download: searchParams.get("download") === "1",
    });
  },
);

export const DELETE = withApiContext<{ id: string }>(
  policies.session,
  async ({ request, ctx, params }) => {
    // Malformed path-segment id → 404 per docs/platform/api-conventions.md
    // § IDs. The idempotent-success branch below is only for the
    // well-formed-but-no-longer-exists case; collapsing both into 204
    // would leak whether `{id}` is even shaped like a valid integer.
    const attachmentId = parseId(params.id);
    if (!attachmentId) return notFound("Attachment");

    const attachment = await prisma.attachment.findUnique({
      where: { id: attachmentId },
      include: {
        submission: { select: { userId: true, collaborators: { select: { userId: true } } } },
      },
    });
    // Row already gone — idempotent success. Hard-delete has no
    // "already deleted" tombstone to detect, so the only signal is
    // findUnique returning null. Distinguished from malformed-id
    // (404) above so the convention's "404 on invalid path id"
    // posture still holds.
    if (!attachment) return new Response(null, { status: 204 });
    if (!canAccessSubmission(ctx, attachment.submission)) return forbidden();

    if (ctx.userId == null) {
      return apiError(500, "Internal Error", "Session has no userId");
    }

    // Hard-delete the row and emit the audit event inside one tx so
    // the snapshot persists if and only if the row goes away. Also
    // bump the parent entry/draft's updatedAt so the delta endpoint
    // surfaces this entry/draft as upserted (its nested attachments
    // list will be shorter). Submission-scope attachments don't need
    // a parent bump — they ride the standalone deleted-channel on
    // /changes which queries the Event table directly.
    const eventContext = await currentContext(ctx, request);
    // Claim the delete atomically — `deleteMany`'s count answers "did
    // THIS request win?" (same primitive as /complete's finalization
    // lock). Two concurrent DELETEs (double-tap, parallel tabs) both
    // pass the findUnique above; without the claim the loser's
    // `delete()` threw P2025 → 500 (observed in prod 2026-06-11). The
    // loser now exits with the same idempotent 204 as the row-already-
    // gone branch and skips the audit/bump/unlink the winner did.
    let claimed = false;
    await prisma.$transaction(async (tx) => {
      const claim = await tx.attachment.deleteMany({ where: { id: attachmentId } });
      if (claim.count === 0) return;
      claimed = true;
      if (attachment.entryId !== null) {
        await tx.submissionEntry.update({
          where: { id: attachment.entryId },
          data: { updatedAt: new Date() },
        });
      } else if (attachment.draftId !== null) {
        await tx.draftEntry.update({
          where: { id: attachment.draftId },
          data: { updatedAt: new Date() },
        });
      }
      // Draft-scope deletes aren't audited — drafts are pre-finalize
      // workspace. For submission- and entry-scope, record the
      // canonical attachment_deleted event with the full pre-delete
      // snapshot (so audit-readers can resolve filePath / scope FKs /
      // metadata long after the row itself is gone).
      if (attachment.draftId == null) {
        await recordEvent({
          client: tx,
          action: EventAction.attachment_deleted,
          target: { type: EventTargetType.attachment, id: attachment.id },
          payload: { before: attachment },
          ...eventContext,
        });
      }
    });

    // Lost the claim — the winner handles unlink + notify.
    if (!claimed) return new Response(null, { status: 204 });

    // File unlink happens AFTER the tx commits. Filesystem ops are
    // non-transactional; running them inside the tx would leak files
    // on tx rollback. Best-effort unlink — a missing variant is not
    // an error (file-storage.md tolerates the gap when `_opt` /
    // `_thumb` are absent). Failures log but don't fail the request:
    // the operator-visible state (row gone) is what they care about,
    // and the orphaned blob is recoverable from the audit snapshot if
    // needed.
    await unlinkWithVariants(attachment.filePath);

    notifySubmissionChange(attachment.submissionId);
    return new Response(null, { status: 204 });
  },
);
