import prisma from "@/lib/db";
import { withApiContext, policies, type RouteContext } from "@/lib/api/with-api-context";
import { respond } from "@/lib/api/respond";
import { badRequest, notFound, zodError } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import {
  EntryType,
  EntryTypeMeta,
  EventAction,
  EventTargetType,
  QcStatus,
} from "@/lib/enum-metadata";
import { qcSchema, qcResponseSchema } from "@/lib/schemas/entry-actions";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { notifySubmissionChange } from "@/lib/realtime/notify";
import { touchEntry, type PrismaTx } from "@/lib/submissions/entries/shared";
import { mainlineInspectionReadInclude } from "@/lib/submissions/entries/mainline-inspection";
import { lateralInspectionReadInclude } from "@/lib/submissions/entries/lateral-inspection";
import { branchInspectionReadInclude } from "@/lib/submissions/entries/branch-inspection";

interface QcRow {
  qcStatus: QcStatus | null;
  qcNotes: string | null;
}

export const PATCH = withApiContext<{ entryId: string }>(policies.pmOnly, qcReview);

async function qcReview({
  request,
  ctx,
  params,
}: RouteContext<{ entryId: string }>): Promise<Response> {
  const entryId = parseId(params.entryId);
  if (!entryId) return notFound("Entry");

  const entry = await prisma.submissionEntry.findUnique({
    where: { id: entryId },
    select: { id: true, entryType: true, submissionId: true },
  });

  if (!entry) return notFound("Entry");
  if (EntryTypeMeta[entry.entryType].category !== "inspection") {
    return badRequest("QC only applies to inspection entries");
  }

  const raw: unknown = await request.json().catch(() => null);
  const result = qcSchema.safeParse(raw);
  if (!result.success) return zodError(result);

  const body = result.data;

  // Decide whether this PATCH represents an accepted/rejected state
  // transition or a generic update — the generic-update branch needs
  // a full typed-entry `before` snapshot to match the sub-PR 6
  // `submission_entry_updated` shape that readers will assume.
  const previous = await readChildQc(entry.entryType, entryId);
  const previousQcNotes = previous?.qcNotes ?? null;
  const previousQcStatus = previous?.qcStatus ?? null;
  const newQcNotes = body.qcNotes !== undefined ? body.qcNotes || null : previousQcNotes;

  const statusChanged = body.qcStatus !== undefined && previousQcStatus !== body.qcStatus;
  const notesChanged = body.qcNotes !== undefined && previousQcNotes !== newQcNotes;
  const willEmitGenericUpdate =
    (statusChanged && body.qcStatus !== QcStatus.accepted && body.qcStatus !== QcStatus.rejected) ||
    (!statusChanged && notesChanged);

  // Pre-load the full typed-entry `before` snapshot for the generic
  // update branch — pattern matches sub-PR 6 entry PATCH routes.
  const beforeFull = willEmitGenericUpdate
    ? await loadFullTypedEntry(entry.entryType, entryId)
    : null;

  const eventContext = await currentContext(ctx, request);

  // Atomic: write the QC fields on the typed child, bump base
  // updatedAt so peer-device polls detect the PM action, and record
  // the matching audit event — all in one tx so any failure rolls
  // back the write along with the audit row. Action picks per the
  // state change: status transitions to accepted/rejected get their
  // dedicated actions; notes-only edits (or status cleared to null)
  // fall through to submission_entry_updated which carries full
  // typed-entry { before, after } snapshots.
  const updated = await prisma.$transaction(async (tx) => {
    const row = await writeChildQc(tx, entry.entryType, entryId, {
      ...(body.qcNotes !== undefined && { qcNotes: body.qcNotes || null }),
      ...(body.qcStatus !== undefined && { qcStatus: body.qcStatus }),
    });
    await touchEntry(tx, entryId);

    if (statusChanged && body.qcStatus === QcStatus.accepted) {
      await recordEvent({
        client: tx,
        action: EventAction.submission_entry_accepted,
        target: { type: EventTargetType.submission_entry, id: entryId },
        payload: { previousQcStatus, notes: newQcNotes },
        ...eventContext,
      });
    } else if (statusChanged && body.qcStatus === QcStatus.rejected) {
      await recordEvent({
        client: tx,
        action: EventAction.submission_entry_rejected,
        target: { type: EventTargetType.submission_entry, id: entryId },
        payload: { previousQcStatus, notes: newQcNotes },
        ...eventContext,
      });
    } else if (willEmitGenericUpdate) {
      const afterFull = await loadFullTypedEntryTx(tx, entry.entryType, entryId);
      await recordEvent({
        client: tx,
        action: EventAction.submission_entry_updated,
        target: { type: EventTargetType.submission_entry, id: entryId },
        payload: { before: beforeFull, after: afterFull },
        ...eventContext,
      });
    }

    return row;
  });

  notifySubmissionChange(entry.submissionId);
  return respond(qcResponseSchema, updated);
}

/** Load the full typed-entry read shape (base + typed child +
 *  relations per the per-type readInclude). Used to build the
 *  `{ before, after }` snapshots emitted with `submission_entry_updated`
 *  — matches sub-PR 6 entry PATCH writers so audit readers see one
 *  shape across all updated-event sources. The `before` snapshot is
 *  read pre-tx via the prisma client; the `after` snapshot is read
 *  inside the tx so the audit row sees the write that just happened
 *  in the same transaction. */
async function loadFullTypedEntry(entryType: EntryType, id: number) {
  return loadFullTypedEntryTx(prisma, entryType, id);
}

async function loadFullTypedEntryTx(
  client: PrismaTx | typeof prisma,
  entryType: EntryType,
  id: number,
) {
  if (entryType === EntryType.mainline_inspection) {
    return client.mainlineInspection.findUnique({
      where: { id },
      include: mainlineInspectionReadInclude,
    });
  }
  if (entryType === EntryType.lateral_inspection) {
    return client.lateralInspection.findUnique({
      where: { id },
      include: lateralInspectionReadInclude,
    });
  }
  // EntryType.branch_inspection (caller guarantees inspection types only)
  return client.branchInspection.findUnique({
    where: { id },
    include: branchInspectionReadInclude,
  });
}

async function readChildQc(entryType: EntryType, id: number): Promise<QcRow | null> {
  if (entryType === EntryType.mainline_inspection) {
    return prisma.mainlineInspection.findUnique({
      where: { id },
      select: { qcStatus: true, qcNotes: true },
    });
  }
  if (entryType === EntryType.lateral_inspection) {
    return prisma.lateralInspection.findUnique({
      where: { id },
      select: { qcStatus: true, qcNotes: true },
    });
  }
  if (entryType === EntryType.branch_inspection) {
    return prisma.branchInspection.findUnique({
      where: { id },
      select: { qcStatus: true, qcNotes: true },
    });
  }
  return null;
}

async function writeChildQc(
  tx: PrismaTx,
  entryType: EntryType,
  id: number,
  data: { qcStatus?: QcStatus | null; qcNotes?: string | null },
): Promise<QcRow> {
  if (entryType === EntryType.mainline_inspection) {
    return tx.mainlineInspection.update({
      where: { id },
      data,
      select: { qcStatus: true, qcNotes: true },
    });
  }
  if (entryType === EntryType.lateral_inspection) {
    return tx.lateralInspection.update({
      where: { id },
      data,
      select: { qcStatus: true, qcNotes: true },
    });
  }
  // EntryType.branch_inspection (caller guarantees inspection types only)
  return tx.branchInspection.update({
    where: { id },
    data,
    select: { qcStatus: true, qcNotes: true },
  });
}
