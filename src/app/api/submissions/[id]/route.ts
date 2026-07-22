/**
 * Submission detail endpoint — GET the submission with merged
 * typed-entry rows, PATCH header fields (date, truck, project, etc.)
 * via the field-level optimistic-locking patches shape, and DELETE
 * a non-submitted submission (draft or archived; only
 * `SubmissionStatus.submitted` is rejected). DELETE cascades and
 * physically unlinks each
 * Attachment's `filePath` blob from disk before the cascade wipes
 * the rows. Image variants (`_opt` / `_thumb`) are NOT unlinked
 * today — a known gap, see docs/platform/file-storage.md § "Known
 * gaps in the cleanup model". Entry CRUD lives on per-type sibling
 * routes.
 *
 * Specs:
 *   - docs/entry/entry-api-surface.md (the mixed GET shape and the
 *     per-type entry routes this container holds)
 *   - docs/entry/multi-device-editing.md § "Submission PATCH" (the
 *     patches body + conflict shape used by this route's PATCH)
 *   - docs/platform/file-storage.md § "Delete" (cascade physical
 *     unlink behavior + the variant-orphan gap)
 */

import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessSubmission, isPmPlus } from "@/lib/auth/guards";
import { conflict, forbidden, notFound, zodError } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { parseCalendarDate } from "@/lib/timezone";
import { EventAction, EventTargetType, SubmissionStatus } from "@/lib/enum-metadata";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import {
  patchSubmissionSchema,
  isSubmissionPatchableField,
  submissionHeaderResponseSchema,
  submissionDetailResponseSchema,
} from "@/lib/schemas/submission";
import { submissionHeaderInclude, submissionDetailInclude } from "@/lib/submissions/includes";
import { respond } from "@/lib/api/respond";
import { loadSubmissionEntries } from "@/lib/submissions/entries/load";
import { detectConflicts, fieldConflictResponse, type Patches } from "@/lib/submissions/patches";
import { notifySubmissionChange } from "@/lib/realtime/notify";
import path from "path";
import fs from "fs/promises";
import { STORAGE_PATH } from "@/lib/settings";

export const GET = withApiContext<{ id: string }>(
  policies.authenticated,
  async ({ ctx, params }) => {
    const id = parseId(params.id);
    if (!id) return notFound("Submission");

    const log = await prisma.submission.findUnique({
      where: { id },
      include: submissionDetailInclude,
    });

    if (!log) return notFound("Submission");
    if (!canAccessSubmission(ctx, log)) return forbidden();

    // Entries live in 20 typed child tables — parallel typed fetch +
    // merge. Returned as a discriminated `LoadedEntry[]` with a `kind`
    // tag per row.
    const entries = await loadSubmissionEntries(id);

    return respond(submissionDetailResponseSchema, { ...log, entries });
  },
);

export const PATCH = withApiContext<{ id: string }>(
  policies.authenticated,
  async ({ request, ctx, params }) => {
    const id = parseId(params.id);
    if (!id) return notFound("Submission");

    const log = await prisma.submission.findUnique({
      where: { id },
      include: submissionHeaderInclude,
    });
    if (!log) return notFound("Submission");

    if (!canAccessSubmission(ctx, log)) return forbidden();

    const raw: unknown = await request.json().catch(() => null);
    const parsed = patchSubmissionSchema.safeParse(raw);
    if (!parsed.success) return zodError(parsed);

    // Drop unknown patches up front.
    const filteredPatches: Patches = {};
    for (const [field, patch] of Object.entries(parsed.data.patches)) {
      if (isSubmissionPatchableField(field)) filteredPatches[field] = patch;
    }

    // Operator changes remain PM+-only on top of the field-level lock.
    if ("userId" in filteredPatches && !isPmPlus(ctx)) {
      return forbidden();
    }

    // Snapshot for conflict detection. Date column serializes to a
    // YYYY-MM-DD string client-side; mirror that here so baselines
    // line up.
    const dateString = log.workDate.toISOString().slice(0, 10);
    const currentSnapshot: Record<string, unknown> = {};
    for (const field of Object.keys(filteredPatches)) {
      if (field === "workDate") {
        currentSnapshot.workDate = dateString;
      } else {
        currentSnapshot[field] = (log as Record<string, unknown>)[field];
      }
    }

    const conflicts = detectConflicts(filteredPatches, currentSnapshot);
    if (conflicts.length > 0) {
      return fieldConflictResponse(conflicts, currentSnapshot);
    }

    // Build update payload.
    const updateData: Record<string, unknown> = {};
    for (const [field, patch] of Object.entries(filteredPatches)) {
      let nextValue: unknown = patch.to;
      if (field === "workDate" && typeof nextValue === "string") {
        // Calendar day → UTC-midnight for the `@db.Date` column. (Was
        // `new Date(s + "T00:00:00")` — server-local-zone-dependent.)
        nextValue = parseCalendarDate(nextValue);
      }
      updateData[field] = nextValue;
    }

    // No-op PATCH: every field in the request body either matched the
    // current value or got filtered out by detectConflicts. Don't write,
    // don't audit, don't notify — just return the current header (`log`
    // is unchanged, so it IS the current state). patchesSchema accepts an
    // empty object; without this guard Prisma would still execute the
    // empty `update({ data: {} })`, the audit event would either fire
    // (with before === after, a false "edit") or get skipped via the
    // downstream guard while the DB round-trip already happened.
    if (Object.keys(updateData).length === 0) {
      return respond(submissionHeaderResponseSchema, log);
    }

    // Capture the full BEFORE snapshot for the audit payload —
    // submission_updated wants the canonical { before, after } pair.
    // Reads outside the tx are fine here (Submission rows are owner-
    // gated and the conflict check above already pinned the version
    // we're editing); the write + audit insert atomically commit inside
    // the tx below.
    const before = await prisma.submission.findUnique({
      where: { id },
      include: { collaborators: { select: { userId: true } } },
    });
    const eventContext = await currentContext(ctx, request);

    const header = await prisma.$transaction(async (tx) => {
      const row = await tx.submission.update({
        where: { id },
        data: updateData,
      });
      // Owner change is a symmetric swap on the collaborator junction:
      //   - drop the NEW owner from collaborators (avoids double-display
      //     in the chip surface + redundant junction row)
      //   - add the PREVIOUS owner as a collaborator (preserves their
      //     edit access — without this they'd silently lose access when
      //     a PM reassigns primary, which was the reported behavior)
      // createMany skipDuplicates handles the edge case where the
      // previous owner was somehow already on the list (composite PK
      // would otherwise reject); deleteMany is naturally idempotent.
      if (typeof updateData.userId === "number" && updateData.userId !== log.userId) {
        // userId edits are gated to PM+ session above (line 172), so
        // ctx.userId is always a real human id at this point.
        const actorId = ctx.userId!;
        await tx.submissionCollaborator.deleteMany({
          where: { submissionId: id, userId: updateData.userId },
        });
        await tx.submissionCollaborator.createMany({
          data: [{ submissionId: id, userId: log.userId, addedById: actorId }],
          skipDuplicates: true,
        });
      }
      await recordEvent({
        client: tx,
        action: EventAction.submission_updated,
        target: { type: EventTargetType.submission, id },
        payload: { before, after: row },
        ...eventContext,
      });
      // Read the canonical header INSIDE the tx so it's atomically
      // consistent with the write (and reflects an owner swap's
      // collaborator-junction edit). The update's own `row` stays
      // relation-free to feed the audit `after` snapshot above. Reading
      // outside the tx instead would open a "committed but 404" window —
      // a concurrent delete landing between commit and re-read.
      return tx.submission.findUnique({
        where: { id },
        include: submissionHeaderInclude,
      });
    });

    notifySubmissionChange(id);
    return respond(submissionHeaderResponseSchema, header);
  },
);

export const DELETE = withApiContext<{ id: string }>(
  policies.authenticated,
  async ({ ctx, params }) => {
    const id = parseId(params.id);
    if (!id) return notFound("Submission");

    const log = await prisma.submission.findUnique({
      where: { id },
      include: { collaborators: { select: { userId: true } } },
    });
    if (!log) return notFound("Submission");

    // Authorize before any state-specific conflict so an unauthorized caller can't read submission state off the 409.
    if (!canAccessSubmission(ctx, log)) return forbidden();

    if (log.status === SubmissionStatus.submitted) {
      return conflict("Cannot delete a submitted log");
    }

    // Collect every physical file owned by this submission BEFORE the
    // cascade delete wipes the rows. Attachment.submissionId is the
    // single root — one query covers submission-scope, entry-scope, and
    // draft-scope rows. Best-effort unlink; a missing blob is not an
    // error. NOTE: only the primary `filePath` blob is unlinked here.
    // Image variants (`_opt`, `_thumb`) are orphaned — known gap, see
    // docs/platform/file-storage.md § Delete. One-line fix is to swap
    // `fs.unlink` for `unlinkWithVariants`; deferred as its own
    // follow-up.
    const allAttachments = await prisma.attachment.findMany({
      where: { submissionId: id },
      select: { filePath: true },
    });
    for (const f of allAttachments) {
      try {
        await fs.unlink(path.join(STORAGE_PATH, f.filePath));
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code;
        if (code !== "ENOENT") console.error(`[Files] Failed to unlink ${f.filePath}: ${code}`);
      }
    }

    await prisma.submission.delete({ where: { id } });

    return new Response(null, { status: 204 });
  },
);
