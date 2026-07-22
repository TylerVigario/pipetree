/**
 * Submission collaborator add endpoint — the owner (or PM+)
 * grants edit access to another operator. The added operator gets
 * everything the owner can do (entries, drafts, attachments, lock/
 * submit/archive) EXCEPT mutating the collaborator list itself
 * (which stays owner+PM only). A collaborator can remove themselves
 * via the DELETE counterpart.
 *
 * Audit: each addition records a `submission_collaborator_added`
 * Event on the submission. Payload carries the added operator's
 * userId; the actor (who initiated) lives in Event.actorUserId.
 *
 * Removal endpoint: DELETE /api/submissions/{id}/collaborators/{userId}.
 */

import { z } from "zod";
import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessOwn } from "@/lib/auth/guards";
import { apiError, badRequest, conflict, forbidden, notFound, zodError } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { EventAction, EventTargetType, UserRole } from "@/lib/enum-metadata";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { notifySubmissionChange } from "@/lib/realtime/notify";

const addCollaboratorSchema = z.object({
  userId: z.number().int().positive(),
});

export const POST = withApiContext<{ id: string }>(
  policies.session,
  async ({ request, ctx, params }) => {
    const submissionId = parseId(params.id);
    if (!submissionId) return notFound("Submission");

    const log = await prisma.submission.findUnique({
      where: { id: submissionId },
      select: { userId: true, collaborators: { select: { userId: true } } },
    });
    if (!log) return notFound("Submission");

    // Add/remove is owner+PM only (collaborators get
    // everything else but not collaborator-list mutation).
    if (!canAccessOwn(ctx, log.userId)) return forbidden();

    const parsed = addCollaboratorSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return zodError(parsed);
    const { userId: targetUserId } = parsed.data;

    if (targetUserId === log.userId) {
      return badRequest("Owner cannot be added as a collaborator");
    }

    // Idempotent — already a collaborator → 204 success, no event.
    if (log.collaborators.some((c) => c.userId === targetUserId)) {
      return new Response(null, { status: 204 });
    }

    const targetUser = await prisma.user.findUnique({
      where: { id: targetUserId },
      select: { id: true, active: true, role: true },
    });
    if (!targetUser) return notFound("User");
    if (!targetUser.active) return conflict("User is not active");
    if (![UserRole.admin, UserRole.manager, UserRole.operator].includes(targetUser.role)) {
      return badRequest("User role cannot be a submission collaborator");
    }

    if (ctx.userId == null) {
      return apiError(500, "Internal Error", "Session has no userId");
    }
    const eventContext = await currentContext(ctx, request);
    const actorUserId = ctx.userId;

    await prisma.$transaction(async (tx) => {
      const created = await tx.submissionCollaborator.create({
        data: {
          submissionId,
          userId: targetUserId,
          addedById: actorUserId,
        },
      });
      await recordEvent({
        client: tx,
        action: EventAction.submission_collaborator_added,
        target: { type: EventTargetType.submission, id: submissionId },
        payload: { after: created },
        ...eventContext,
      });
    });

    notifySubmissionChange(submissionId);
    return new Response(null, { status: 204 });
  },
);
