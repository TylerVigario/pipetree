/**
 * Share-link revocation.
 *
 *   DELETE — revoke (set `revokedAt`). 204. Idempotent: an already-
 *            revoked link is a no-op 204 without a second audit event
 *            (`updateMany` with a `revokedAt: null` filter is the
 *            claim — same race-safe primitive as attachment delete).
 *
 * Policy: `session` + `canAccessSubmission` on the link's submission —
 * anyone who could have minted it can kill it. Audited as
 * `share_link_revoked` on the submission's timeline.
 */

import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessSubmission } from "@/lib/auth/guards";
import { apiError, forbidden, notFound } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { EventAction, EventTargetType } from "@/lib/enum-metadata";
import { toShareLinkView } from "@/lib/share/share-links";

export const DELETE = withApiContext<{ id: string }>(
  policies.session,
  async ({ request, ctx, params }) => {
    const linkId = parseId(params.id);
    if (!linkId) return notFound("Share link");

    try {
      const link = await prisma.shareLink.findUnique({
        where: { id: linkId },
        include: {
          submission: { select: { userId: true, collaborators: { select: { userId: true } } } },
        },
      });
      if (!link) return notFound("Share link");
      if (!canAccessSubmission(ctx, link.submission)) return forbidden();

      // Already revoked — idempotent success, no second audit event.
      if (link.revokedAt !== null) return new Response(null, { status: 204 });

      const revokedAt = new Date();
      const eventContext = await currentContext(ctx, request);
      await prisma.$transaction(async (tx) => {
        // Claim the revocation atomically — the `revokedAt: null`
        // filter makes double-taps and parallel tabs converge on one
        // audit event (the loser's count is 0 and it skips the write).
        const claim = await tx.shareLink.updateMany({
          where: { id: linkId, revokedAt: null },
          data: { revokedAt },
        });
        if (claim.count === 0) return;
        // Snapshot re-read INSIDE the tx, after the claim — the outer
        // authz read can be stale by the time the claim lands (a
        // public view bumps viewCount/lastViewedAt in between). The
        // claim changed exactly one field, so `before` is the fresh
        // row with revokedAt nulled back.
        const fresh = await tx.shareLink.findUniqueOrThrow({ where: { id: linkId } });
        const after = toShareLinkView(fresh);
        await recordEvent({
          client: tx,
          ...eventContext,
          action: EventAction.share_link_revoked,
          target: { type: EventTargetType.submission, id: link.submissionId },
          payload: {
            before: { ...after, revokedAt: null },
            after,
          },
        });
      });

      return new Response(null, { status: 204 });
    } catch (error) {
      console.error("Error revoking share link:", error);
      return apiError(500, "Internal Error", "Failed to revoke share link");
    }
  },
);
