/**
 * Shared Prisma include shapes for submissions.
 *
 * After CTI there's no single "entry with every child" include —
 * mixed-type reads go through `loadSubmissionEntries` in
 * `entry-reads.ts` which issues one targeted query per typed child.
 * Single-entry reads (e.g. re-fetch after POST /<type>) use the
 * per-type queries inline in the route handler.
 */

import { Prisma } from "@generated/prisma/client";

/**
 * Submission header relations (user, project, truck, collaborators)
 * used by list and detail endpoints that don't need full entries.
 *
 * Collaborators carry just `userId` here — sufficient for authz checks
 * (`canAccessSubmission` walks the array). UI consumers wanting richer
 * collaborator display (names, initials) extend with a nested
 * `user: { select: { ... } }` on the per-route include.
 */
export const submissionHeaderInclude = {
  user: { select: { id: true, initials: true, firstName: true, lastName: true } },
  project: { select: { id: true, name: true } },
  truck: { select: { id: true, name: true, friendlyName: true } },
  collaborators: { select: { userId: true } },
} as const satisfies Prisma.SubmissionInclude;

// Attachment render order: category, then upload time, then `id` as a
// final tiebreaker for same-millisecond uploads (matches baseEntryInclude).
const attachmentOrder = [
  { category: "asc" as const },
  { createdAt: "asc" as const },
  { id: "asc" as const },
];

/**
 * Full detail include for GET /api/submissions/[id]: header relations plus
 * active drafts (with their attachments) and submission-scope attachments.
 * Extracted from the route so the response contract
 * (`submissionDetailResponseSchema`) can derive its payload type from the
 * exact include the query uses.
 */
export const submissionDetailInclude = {
  ...submissionHeaderInclude,
  drafts: {
    // Active drafts only — finalize and discard both set `removedAt`.
    where: { removedAt: null },
    orderBy: { sortOrder: "asc" as const },
    include: {
      attachments: {
        orderBy: attachmentOrder,
        include: { imageMetadata: true, pdfMetadata: true },
      },
    },
  },
  attachments: {
    // Submission-scope attachments (Map / JSA / Documents).
    where: { entryId: null, draftId: null },
    orderBy: attachmentOrder,
    include: { imageMetadata: true, pdfMetadata: true },
  },
} as const satisfies Prisma.SubmissionInclude;

export type SubmissionDetailPayload = Prisma.SubmissionGetPayload<{
  include: typeof submissionDetailInclude;
}>;
