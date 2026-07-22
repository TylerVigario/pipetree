import { EventAction, EventTargetType } from "@/lib/enum-metadata";
import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessSubmission } from "@/lib/auth/guards";
import { badRequest, forbidden, notFound, zodError } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { z } from "zod";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { notifySubmissionChange } from "@/lib/realtime/notify";

export const PATCH = withApiContext<{ id: string }>(
  policies.authenticated,
  async ({ request, ctx, params }) => {
    const submissionId = parseId(params.id);
    if (!submissionId) return notFound("Submission");

    const log = await prisma.submission.findUnique({
      where: { id: submissionId },
      include: { collaborators: { select: { userId: true } } },
    });
    if (!log) return notFound("Submission");

    if (!canAccessSubmission(ctx, log)) return forbidden();

    const raw: unknown = await request.json().catch(() => null);
    // No min length — a submission with zero entries is consistent
    // with body.order = []. The length-equality check below is what
    // enforces the "must be a permutation of every entry id" contract;
    // for an empty submission, the empty permutation is the right
    // answer (and the write loop runs zero times, a clean no-op).
    const reorderSchema = z.object({ order: z.array(z.number().int().positive()) });
    const result = reorderSchema.safeParse(raw);
    if (!result.success) return zodError(result);

    const body = result.data;

    // Fetch the full set of entry ids on this submission — used for the
    // audit `before` snapshot, the change-count, AND the layer-1 input
    // validation (authz + completeness + uniqueness all in one).
    const existing = await prisma.submissionEntry.findMany({
      where: { submissionId },
      select: { id: true, sortOrder: true },
    });
    const existingIdSet = new Set(existing.map((e) => e.id));

    // Layer 1 (validation): body.order must be a permutation of the
    // submission's entry ids. Three failure modes, each surfaced
    // distinctly so the caller can tell what they did wrong:
    //
    //  - Duplicate id in body.order: `Set(body.order).size < body.order.length`.
    //  - Foreign id (or stale id from a concurrent delete): some id in
    //    body.order isn't in `existingIdSet`. This is the cross-
    //    submission authz guarantee — caller can't reach into another
    //    submission's rows.
    //  - Partial reorder (omitted ids): `body.order.length !== existing.length`.
    //    Pre-fix, the omitted entries would silently keep their
    //    original sortOrder while the listed ids got reassigned from
    //    zero — producing duplicate sortOrders.
    //
    // Order of checks goes from most-specific to least-specific so a
    // request that fails multiple modes surfaces the most diagnostic
    // error (e.g., a foreign-id failure takes precedence over the
    // length-mismatch it implies).
    const orderSet = new Set(body.order);
    if (orderSet.size !== body.order.length) {
      return badRequest("Order array contains duplicate entry ids");
    }
    for (const id of body.order) {
      if (!existingIdSet.has(id)) {
        return badRequest("Order must reference entries belonging to this submission");
      }
    }
    if (body.order.length !== existing.length) {
      return badRequest(
        `Order must reference every entry in the submission (expected ${existing.length}, got ${body.order.length})`,
      );
    }

    const existingMap = new Map(existing.map((e) => [e.id, e.sortOrder]));
    let changedCount = 0;
    body.order.forEach((entryId, index) => {
      if (existingMap.get(entryId) !== index) changedCount++;
    });

    // Reorder + audit in one transaction so the sort-order writes and
    // the `submission_entries_reordered` event commit (or roll back)
    // atomically. The audit payload is built from inputs already in
    // hand (existing snapshot + body.order) — no post-tx read needed.
    const beforeOrder = existing
      .map((e) => ({ id: e.id, sortOrder: e.sortOrder }))
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const afterOrder = body.order.map((id, sortOrder) => ({ id, sortOrder }));
    const eventContext = changedCount > 0 ? await currentContext(ctx, request) : null;

    await prisma.$transaction(async (tx) => {
      // Layer 2 (defense-in-depth): updateMany scoped to
      // `{ id, submissionId }` so even if a future caller bypasses
      // layer 1, the DB write silently no-ops on rows belonging to
      // another submission. Prisma's `update()` only accepts the
      // unique key in `where`, so updateMany is the right primitive
      // here for the compound (id, submissionId) constraint.
      //
      // The `updateMany`-vs-`update` swap loses the throw-on-not-found
      // semantic, which would also catch a row vanishing between the
      // preflight read above and this write (concurrent delete from
      // another device). Sum the per-row counts and assert; throwing
      // mid-tx rolls back both the partial reorder AND the audit row
      // so the caller sees 500 + nothing changed, rather than 204 +
      // silent partial reorder + audit event claiming success.
      let totalUpdated = 0;
      for (let index = 0; index < body.order.length; index++) {
        const result = await tx.submissionEntry.updateMany({
          where: { id: body.order[index], submissionId },
          data: { sortOrder: index },
        });
        totalUpdated += result.count;
      }
      if (totalUpdated !== body.order.length) {
        throw new Error(
          `Reorder race: expected to update ${body.order.length} entries, updated ${totalUpdated} (likely a concurrent delete)`,
        );
      }

      if (changedCount > 0 && eventContext) {
        await recordEvent({
          client: tx,
          action: EventAction.submission_entries_reordered,
          target: { type: EventTargetType.submission, id: submissionId },
          payload: { before: beforeOrder, after: afterOrder },
          ...eventContext,
        });
      }
    });

    notifySubmissionChange(submissionId);
    return new Response(null, { status: 204 });
  },
);
