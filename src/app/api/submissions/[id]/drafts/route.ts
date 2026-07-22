/**
 * Draft entry lifecycle — auto-saved form state that finalizes into a
 * typed `SubmissionEntry` via the typed POST endpoint's `fromDraftId`
 * body field.
 *
 * Specs:
 *   - docs/entry/multi-device-editing.md § "Draft PATCH" + "Draft POST
 *     (finalize) — 404 → 410 distinction" (auto-save cadence, optimistic
 *     locking, finalize semantics)
 *   - docs/entry/entry-storage.md § "Drafts" (the table — has FK
 *     constraints on submissionId / finalizedAsEntryId, and the entry
 *     type is now the Postgres `EntryType` enum column directly;
 *     only the JSON `data` payload is schemaless / unvalidated)
 *   - docs/entry/entry-api-surface.md (the typed POST routes that
 *     consume `fromDraftId` to finalize)
 */

import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessSubmission } from "@/lib/auth/guards";
import { forbidden, notFound, zodError } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { respond } from "@/lib/api/respond";
import { createDraftSchema, draftScalarResponseSchema } from "@/lib/schemas/draft";

export const POST = withApiContext<{ id: string }>(
  policies.session,
  async ({ request, ctx, params }) => {
    const submissionId = parseId(params.id);
    if (!submissionId) return notFound("Submission");

    const log = await prisma.submission.findUnique({
      where: { id: submissionId },
      include: { collaborators: { select: { userId: true } } },
    });
    if (!log) return notFound("Submission");
    if (!canAccessSubmission(ctx, log)) return forbidden();

    const parsed = createDraftSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return zodError(parsed);

    // Next sort order: max across drafts AND finalized entries.
    const [maxEntryOrder, maxDraftOrder] = await Promise.all([
      prisma.submissionEntry.aggregate({ where: { submissionId }, _max: { sortOrder: true } }),
      prisma.draftEntry.aggregate({ where: { submissionId }, _max: { sortOrder: true } }),
    ]);
    const sortOrder =
      Math.max(maxEntryOrder._max?.sortOrder ?? -1, maxDraftOrder._max?.sortOrder ?? -1) + 1;

    const draft = await prisma.draftEntry.create({
      data: {
        submissionId,
        entryType: parsed.data.entryType,
        sortOrder,
        data: parsed.data.data as Parameters<typeof prisma.draftEntry.create>[0]["data"]["data"],
      },
    });

    return respond(draftScalarResponseSchema, draft, { status: 201 });
  },
);
