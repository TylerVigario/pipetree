/**
 * Share-link mint + list for one submission.
 *
 *   POST — mint a new capability URL. 201 { path, link }. The raw
 *          token appears in `path` exactly once; only its SHA-256 is
 *          stored. Audited as `share_link_created` on the submission.
 *   GET  — list the submission's links (sanitized rows, newest first).
 *
 * Policy: `session` + `canAccessSubmission` — the submission's owner,
 * its collaborators, and PM+ can mint/list/revoke. Operators share
 * their own work; the audit trail is the verify that licenses the
 * trust (same model as the project location-edit concession). Service
 * tokens are excluded outright — machines don't publish links.
 *
 * Spec: docs/platform/share-links.md
 */

import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessSubmission } from "@/lib/auth/guards";
import { apiError, badRequest, forbidden, notFound, zodError } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { respond } from "@/lib/api/respond";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { EventAction, EventTargetType } from "@/lib/enum-metadata";
import {
  mintShareToken,
  shareLinkExpiry,
  shareLinkPath,
  toShareLinkView,
} from "@/lib/share/share-links";
import {
  shareLinkMintRequestSchema,
  shareLinkMintResponseSchema,
  shareLinkListResponseSchema,
} from "@/lib/schemas/share-link";

async function loadSubmissionForShare(submissionId: number) {
  return prisma.submission.findUnique({
    where: { id: submissionId },
    select: { id: true, userId: true, collaborators: { select: { userId: true } } },
  });
}

export const POST = withApiContext<{ id: string }>(
  policies.session,
  async ({ request, ctx, params }) => {
    const submissionId = parseId(params.id);
    if (!submissionId) return notFound("Submission");

    try {
      const submission = await loadSubmissionForShare(submissionId);
      if (!submission) return notFound("Submission");
      if (!canAccessSubmission(ctx, submission)) return forbidden();

      // Body is optional — an absent/empty body mints the default
      // indefinite link. Malformed JSON is a 400, NOT a silent default:
      // expiresInDays changes lifecycle semantics, so a garbled payload
      // must fail loudly rather than mint something the caller didn't ask
      // for. (Empty-vs-malformed requires reading text first —
      // request.json() can't distinguish them.)
      const bodyText = await request.text();
      let rawBody: unknown = {};
      if (bodyText.trim() !== "") {
        try {
          rawBody = JSON.parse(bodyText);
        } catch {
          return badRequest("Request body must be valid JSON");
        }
      }
      const parsed = shareLinkMintRequestSchema.safeParse(rawBody);
      if (!parsed.success) return zodError(parsed);

      const { raw, tokenHash } = mintShareToken();
      if (ctx.userId == null) {
        return apiError(500, "Internal Error", "Session has no userId");
      }

      const eventContext = await currentContext(ctx, request);
      const link = await prisma.$transaction(async (tx) => {
        const created = await tx.shareLink.create({
          data: {
            tokenHash,
            submissionId,
            createdById: ctx.userId!,
            expiresAt: shareLinkExpiry(parsed.data.expiresInDays),
          },
        });
        // Audited on the submission's timeline — "who exposed this,
        // when, until when." The payload is the sanitized row; the
        // credential never enters the audit stream.
        await recordEvent({
          client: tx,
          ...eventContext,
          action: EventAction.share_link_created,
          target: { type: EventTargetType.submission, id: submissionId },
          payload: { after: toShareLinkView(created) },
        });
        return created;
      });

      return respond(
        shareLinkMintResponseSchema,
        { path: shareLinkPath(raw), link: toShareLinkView(link) },
        { status: 201 },
      );
    } catch (error) {
      console.error("Error minting share link:", error);
      return apiError(500, "Internal Error", "Failed to create share link");
    }
  },
);

export const GET = withApiContext<{ id: string }>(policies.session, async ({ ctx, params }) => {
  const submissionId = parseId(params.id);
  if (!submissionId) return notFound("Submission");

  try {
    const submission = await loadSubmissionForShare(submissionId);
    if (!submission) return notFound("Submission");
    if (!canAccessSubmission(ctx, submission)) return forbidden();

    const links = await prisma.shareLink.findMany({
      where: { submissionId },
      orderBy: { createdAt: "desc" },
    });
    return respond(shareLinkListResponseSchema, links.map(toShareLinkView));
  } catch (error) {
    console.error("Error listing share links:", error);
    return apiError(500, "Internal Error", "Failed to list share links");
  }
});
