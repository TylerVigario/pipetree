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
import { patchDraftSchema, draftScalarResponseSchema } from "@/lib/schemas/draft";
import { detectConflicts, fieldConflictResponse } from "@/lib/submissions/patches";
import { draftFinalizedResponse } from "@/lib/submissions/draft-finalize";
import { notifySubmissionChange } from "@/lib/realtime/notify";

export const PATCH = withApiContext<{ id: string; draftId: string }>(
  policies.session,
  async ({ request, ctx, params }) => {
    const p = params;
    const submissionId = parseId(p.id);
    const draftId = parseId(p.draftId);
    if (!submissionId) return notFound("Submission");
    if (!draftId) return notFound("Draft");

    const draft = await prisma.draftEntry.findUnique({
      where: { id: draftId },
      include: {
        submission: { select: { userId: true, collaborators: { select: { userId: true } } } },
      },
    });
    if (!draft || draft.submissionId !== submissionId) return notFound("Draft");
    if (!canAccessSubmission(ctx, draft.submission)) return forbidden();

    // Draft was already finalized OR discarded by another device — return
    // 410 so the client can clean up local state instead of clobbering a
    // tombstone. `finalizedEntryId` is null for the discard case; the
    // client treats both as "draft gone." Spec § "Draft POST (finalize)
    // — 404 → 410 distinction" + the unified `removedAt` cursor.
    if (draft.removedAt !== null) {
      return draftFinalizedResponse(draft.finalizedAsEntryId);
    }

    const parsed = patchDraftSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return zodError(parsed);

    // Snapshot the keys the client is patching so detectConflicts has
    // something to compare each `from` against. Drafts are schemaless
    // (the blob is whatever the typed form is for that entry type), so
    // missing keys map to null — same convention as buildPatches.
    const currentBlob = (draft.data as Record<string, unknown> | null) ?? {};
    const currentSnapshot: Record<string, unknown> = {};
    for (const key of Object.keys(parsed.data.patches)) {
      currentSnapshot[key] = currentBlob[key] ?? null;
    }

    const conflicts = detectConflicts(parsed.data.patches, currentSnapshot);
    if (conflicts.length > 0) {
      // Echo the full current blob so the client can populate its
      // conflict modal without a follow-up GET.
      return fieldConflictResponse(conflicts, currentBlob);
    }

    // Apply patches by merging `to` values onto the current blob.
    const nextBlob: Record<string, unknown> = { ...currentBlob };
    for (const [key, patch] of Object.entries(parsed.data.patches)) {
      nextBlob[key] = patch.to;
    }

    const updated = await prisma.draftEntry.update({
      where: { id: draftId },
      data: {
        data: nextBlob as Parameters<typeof prisma.draftEntry.update>[0]["data"]["data"],
      },
    });

    notifySubmissionChange(submissionId);
    return respond(draftScalarResponseSchema, updated);
  },
);

export const DELETE = withApiContext<{ id: string; draftId: string }>(
  policies.session,
  async ({ ctx, params }) => {
    const p = params;
    const submissionId = parseId(p.id);
    const draftId = parseId(p.draftId);
    if (!submissionId) return notFound("Submission");
    if (!draftId) return notFound("Draft");

    const draft = await prisma.draftEntry.findUnique({
      where: { id: draftId },
      include: {
        submission: { select: { userId: true, collaborators: { select: { userId: true } } } },
      },
    });
    if (!draft || draft.submissionId !== submissionId) return notFound("Draft");
    if (!canAccessSubmission(ctx, draft.submission)) return forbidden();

    // Finalized drafts are tombstones — discarding one makes no sense
    // (the entry already exists). Return 410 with the entry id so the
    // client can navigate there.
    if (draft.finalizedAsEntryId !== null) {
      return draftFinalizedResponse(draft.finalizedAsEntryId);
    }

    // Already discarded — idempotent success.
    if (draft.removedAt !== null) return new Response(null, { status: 204 });

    // Soft-delete. removedAt is load-bearing for the multi-device
    // 410 Gone finalize-tombstone path (peer device's late finalize
    // sees this row + returns 410). Attachments + their blobs stay
    // on disk until the daily `pipetree-files-sweep.timer` reaps
    // drafts past FILES_SWEEP_DRAFT_RETENTION_DAYS and unlinks the
    // orphan files. See src/lib/files/sweep.ts.
    await prisma.draftEntry.update({
      where: { id: draftId },
      data: { removedAt: new Date() },
    });

    notifySubmissionChange(submissionId);
    return new Response(null, { status: 204 });
  },
);
