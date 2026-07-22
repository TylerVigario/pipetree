/**
 * Submission collaborator remove endpoint — three flavors:
 *
 * - Owner OR PM+ removes any collaborator.
 * - A collaborator removes themselves (self-remove always allowed).
 *
 * Idempotent on "already not a collaborator" (returns 204 success,
 * no audit event). Audit: `submission_collaborator_removed` Event
 * with payload `{ userId }` and actor on the Event row. Self-remove
 * has `payload.userId === actorUserId`.
 *
 * Companion endpoint: POST /api/submissions/{id}/collaborators.
 */

import { Prisma } from "@generated/prisma/client";
import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessOwn } from "@/lib/auth/guards";
import { apiError, forbidden, notFound } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { EventAction, EventTargetType } from "@/lib/enum-metadata";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { notifySubmissionChange } from "@/lib/realtime/notify";

export const DELETE = withApiContext<{ id: string; userId: string }>(
  policies.session,
  async ({ request, ctx, params }) => {
    const { id: idRaw, userId: userIdRaw } = params;
    const submissionId = parseId(idRaw);
    const targetUserId = parseId(userIdRaw);
    if (!submissionId) return notFound("Submission");
    if (!targetUserId) return notFound("Collaborator");

    const log = await prisma.submission.findUnique({
      where: { id: submissionId },
      select: { userId: true, collaborators: { select: { userId: true } } },
    });
    if (!log) return notFound("Submission");

    // Authz — owner/PM removes anyone; collaborator can remove only
    // themselves. The owner cannot be "removed" as a collaborator
    // because they aren't one; the request just no-ops via the
    // idempotent branch below.
    const isOwnerOrPm = canAccessOwn(ctx, log.userId);
    const isSelfRemove = ctx.userId !== null && ctx.userId === targetUserId;
    if (!isOwnerOrPm && !isSelfRemove) return forbidden();

    // Idempotent — already not a collaborator → 204 success, no event.
    if (!log.collaborators.some((c) => c.userId === targetUserId)) {
      return new Response(null, { status: 204 });
    }

    if (ctx.userId == null) {
      return apiError(500, "Internal Error", "Session has no userId");
    }
    const eventContext = await currentContext(ctx, request);

    await prisma.$transaction(async (tx) => {
      // Capture the row inside the tx for the audit `before` snapshot
      // BEFORE the delete removes it. findUnique → delete is a check-
      // then-act pair, so the delete still races against a concurrent
      // remover (Prisma throws P2025 on missing row). Catch the
      // not-found case and treat it as idempotent success — the
      // desired end-state holds, no audit event needed.
      const before = await tx.submissionCollaborator.findUnique({
        where: { submissionId_userId: { submissionId, userId: targetUserId } },
      });
      if (!before) return;
      try {
        await tx.submissionCollaborator.delete({
          where: { submissionId_userId: { submissionId, userId: targetUserId } },
        });
      } catch (e) {
        if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") {
          // Another tx removed it between findUnique and delete. End
          // state matches the request — treat as success, no event.
          return;
        }
        throw e;
      }
      await recordEvent({
        client: tx,
        action: EventAction.submission_collaborator_removed,
        target: { type: EventTargetType.submission, id: submissionId },
        payload: { before },
        ...eventContext,
      });
    });

    notifySubmissionChange(submissionId);
    return new Response(null, { status: 204 });
  },
);
