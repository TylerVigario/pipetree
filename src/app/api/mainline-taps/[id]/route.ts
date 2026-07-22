import { EventAction, EventTargetType } from "@/lib/enum-metadata";
import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { notFound, zodError } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { mainlineInspectionReadInclude } from "@/lib/submissions/entries/mainline-inspection";
import { touchEntry } from "@/lib/submissions/entries/shared";
import { notifySubmissionChange } from "@/lib/realtime/notify";
import { tapObligationSchema } from "@/lib/schemas/entry-actions";
import { respond } from "@/lib/api/respond";
import { mainlineTapResponseSchema } from "@/lib/schemas/tap";

export const PATCH = withApiContext<{ id: string }>(
  policies.pmOnly,
  async ({ request, ctx, params }) => {
    const id = parseId(params.id);
    if (!id) return notFound("Mainline tap");

    const raw: unknown = await request.json().catch(() => null);
    const result = tapObligationSchema.safeParse(raw);
    if (!result.success) return zodError(result);

    const { obligationLevel } = result.data;

    const mainline = await prisma.mainlineTap.findUnique({
      where: { id },
      select: { entryId: true, submissionId: true },
    });
    if (!mainline) return notFound("Mainline tap");

    // Full BEFORE snapshot of the parent inspection — the tap is a
    // relation under mainlineInspectionReadInclude, so the entry-level
    // snapshot captures the tap's pre-update obligation. Audit-readers
    // see the change via the diff between {before, after}'s tap rows.
    //
    // Snapshot + update + after-snapshot + recordEvent all run inside
    // one tx so the tap mutation, the AFTER snapshot it produced, and
    // the audit row commit (or roll back) atomically. Pre-fetched
    // request context hoisted above the tx since `currentContext` is
    // async and tx callbacks shouldn't be doing unrelated awaits.
    const eventContext = await currentContext(ctx, request);

    const updated = await prisma.$transaction(async (tx) => {
      const before = await tx.mainlineInspection.findUnique({
        where: { id: mainline.entryId },
        include: mainlineInspectionReadInclude,
      });

      const tap = await tx.mainlineTap.update({
        where: { id },
        data: { obligationLevel },
      });

      // Bump the parent entry's updatedAt so the delta endpoint
      // (loadSubmissionEntries keyed on entry.updatedAt > since) surfaces this
      // obligation change to other tabs/devices. Before the AFTER snapshot so
      // it captures the bumped value.
      await touchEntry(tx, mainline.entryId);

      const after = await tx.mainlineInspection.findUnique({
        where: { id: mainline.entryId },
        include: mainlineInspectionReadInclude,
      });

      await recordEvent({
        client: tx,
        action: EventAction.submission_entry_updated,
        target: { type: EventTargetType.submission_entry, id: mainline.entryId },
        payload: { before, after },
        ...eventContext,
      });

      return tap;
    });

    // Broadcast so SSE/polling clients refetch — the obligation change is now
    // visible in the delta (touchEntry above) and this tells clients to look.
    notifySubmissionChange(mainline.submissionId);

    return respond(mainlineTapResponseSchema, updated);
  },
);
