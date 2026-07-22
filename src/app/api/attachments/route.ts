/**
 * Attachment listing — GET returns attachments filtered by scope. Exactly
 * one of `?submissionId` or `?entryId` must be provided:
 *
 *   - `?submissionId=N` → submission-scoped only (entryId IS NULL AND
 *     draftId IS NULL). Equivalent to the old
 *     /api/submissions/{id}/attachments.
 *   - `?entryId=N` → all attachments on a finalized entry. Equivalent
 *     to the old /api/submissions/{id}/entries/{entryId}/attachments.
 *
 * Companion endpoints under this same root:
 *   - POST /api/attachments/init                          — start upload session
 *   - PUT  /api/attachments/sessions/{uploadId}/{n}       — upload chunk
 *   - POST /api/attachments/sessions/{uploadId}/complete  — finalize → Attachment
 *   - GET  /api/attachments/sessions/{uploadId}           — session status
 *   - DELETE /api/attachments/sessions/{uploadId}         — cancel session
 *   - DELETE /api/attachments/{id}                        — hard-delete persisted
 *
 * Specs:
 *   - docs/platform/attachments.md (data model + listing/deletion contract)
 *   - docs/platform/resumable-uploads.md (upload protocol)
 *   - docs/platform/file-storage.md (on-disk layout + serving — bytes via GET /api/attachments/{id})
 */

import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessSubmission } from "@/lib/auth/guards";
import { badRequest, forbidden, notFound } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { respond } from "@/lib/api/respond";
import { attachmentListResponseSchema } from "@/lib/submissions/entries/read-schemas";

export const GET = withApiContext(policies.session, async ({ request, ctx }) => {
  const submissionIdRaw = request.nextUrl.searchParams.get("submissionId");
  const entryIdRaw = request.nextUrl.searchParams.get("entryId");

  if ((submissionIdRaw == null) === (entryIdRaw == null)) {
    return badRequest("Exactly one of submissionId or entryId is required");
  }

  if (submissionIdRaw != null) {
    const submissionId = parseId(submissionIdRaw);
    if (!submissionId) return badRequest("Invalid submissionId");

    const submission = await prisma.submission.findUnique({
      where: { id: submissionId },
      select: { userId: true, collaborators: { select: { userId: true } } },
    });
    if (!submission) return notFound("Submission");
    if (!canAccessSubmission(ctx, submission)) return forbidden();

    const attachments = await prisma.attachment.findMany({
      where: { submissionId, entryId: null, draftId: null },
      orderBy: [{ category: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      include: { imageMetadata: true, pdfMetadata: true },
    });
    return respond(attachmentListResponseSchema, attachments);
  }

  // entryIdRaw is set.
  const entryId = parseId(entryIdRaw);
  if (!entryId) return badRequest("Invalid entryId");

  const entry = await prisma.submissionEntry.findUnique({
    where: { id: entryId },
    select: {
      submission: { select: { userId: true, collaborators: { select: { userId: true } } } },
    },
  });
  if (!entry) return notFound("Entry");
  if (!canAccessSubmission(ctx, entry.submission)) return forbidden();

  const attachments = await prisma.attachment.findMany({
    where: { entryId },
    orderBy: [{ category: "asc" }, { createdAt: "asc" }, { id: "asc" }],
    include: { imageMetadata: true, pdfMetadata: true },
  });
  return respond(attachmentListResponseSchema, attachments);
});
