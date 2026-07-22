/**
 * Submission lifecycle transition (lock / unlock / archive / unarchive).
 * Each endpoint is a single state change with role-gated authorization
 * and audit trail.
 *
 * Two orthogonal state dimensions on the `Submission` row:
 *   - `status` cycles through draft → submitted → archived
 *     (`SubmissionStatus.draft`, `SubmissionStatus.submitted`, `SubmissionStatus.archived`).
 *     `archive` route: SubmissionStatus.draft → SubmissionStatus.archived. `unarchive`
 *     route: SubmissionStatus.archived → SubmissionStatus.draft.
 *   - `locked` is a separate boolean column, gated on
 *     `status === SubmissionStatus.submitted`. `lock` route sets it true;
 *     `unlock` route sets it false. The two routes never touch
 *     `status`.
 *
 * Archive is NOT a soft-delete flag — it's a status value. Lock is
 * NOT a status value — it's a separate boolean.
 *
 * No dedicated lifecycle spec exists — the state model is implicit
 * across docs but not formally documented. Authorization rules in
 * docs/platform/auth.md § "Role system". A lifecycle spec is a
 * tracked gap.
 */

import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessSubmission } from "@/lib/auth/guards";
import { conflict, forbidden, notFound } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { EventAction, EventTargetType, SubmissionStatus } from "@/lib/enum-metadata";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { notifySubmissionChange } from "@/lib/realtime/notify";

export const POST = withApiContext<{ id: string }>(
  policies.authenticated,
  async ({ request, ctx, params }) => {
    const submissionId = parseId(params.id);
    if (!submissionId) return notFound("Submission");

    const log = await prisma.submission.findUnique({
      where: { id: submissionId },
      include: { collaborators: { select: { userId: true } } },
    });
    if (!log) return notFound("Submission");

    // Authorize before any state-specific conflict so an unauthorized
    // caller can't read submission state off the 409.
    if (!canAccessSubmission(ctx, log)) return forbidden();

    if (log.status !== SubmissionStatus.submitted) {
      return conflict("Only submitted logs can be unlocked");
    }
    if (!log.locked) {
      return conflict("Log is already unlocked");
    }

    const eventContext = await currentContext(ctx, request);
    await prisma.$transaction(async (tx) => {
      await tx.submission.update({ where: { id: submissionId }, data: { locked: false } });
      await recordEvent({
        client: tx,
        action: EventAction.submission_unlocked,
        target: { type: EventTargetType.submission, id: submissionId },
        payload: {},
        ...eventContext,
      });
    });

    notifySubmissionChange(submissionId);
    return new Response(null, { status: 204 });
  },
);
