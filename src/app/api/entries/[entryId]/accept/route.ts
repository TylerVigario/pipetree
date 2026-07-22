import prisma from "@/lib/db";
import { withApiContext, policies, type RouteContext } from "@/lib/api/with-api-context";
import { badRequest, notFound } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import {
  EntryType,
  EntryTypeMeta,
  EventAction,
  EventTargetType,
  QcStatus,
} from "@/lib/enum-metadata";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { notifySubmissionChange } from "@/lib/realtime/notify";
import { touchEntry, type PrismaTx } from "@/lib/submissions/entries/shared";

export const PATCH = withApiContext<{ entryId: string }>(policies.pmOnly, acceptEntry);

async function acceptEntry({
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
    return badRequest("Accept only applies to inspection entries");
  }

  // PM-workflow QC fields live on the inspection typed children, not on
  // the base SubmissionEntry. Dispatch read + write to the matching
  // child by entryType; the route stays one round trip per side.
  const previousQcStatus = await readChildQcStatus(entry.entryType, entryId);
  if (previousQcStatus === QcStatus.accepted) {
    return badRequest("Entry is already accepted");
  }

  const eventContext = await currentContext(ctx, request);

  // Atomic: write qcStatus on the typed child AND bump base
  // updatedAt so peer-device polls detect the PM action. Without
  // touchEntry the SubmissionEntry row's updatedAt wouldn't advance
  // and other tabs wouldn't see the Accept land. The audit event
  // commits in the same tx so a failure in the event-row insert
  // rolls back the qcStatus change.
  await prisma.$transaction(async (tx) => {
    await writeChildQcStatus(tx, entry.entryType, entryId, QcStatus.accepted);
    await touchEntry(tx, entryId);
    await recordEvent({
      client: tx,
      action: EventAction.submission_entry_accepted,
      target: { type: EventTargetType.submission_entry, id: entryId },
      payload: { previousQcStatus },
      ...eventContext,
    });
  });

  notifySubmissionChange(entry.submissionId);
  return new Response(null, { status: 204 });
}

async function readChildQcStatus(entryType: EntryType, id: number): Promise<QcStatus | null> {
  if (entryType === EntryType.mainline_inspection) {
    const row = await prisma.mainlineInspection.findUnique({
      where: { id },
      select: { qcStatus: true },
    });
    return row?.qcStatus ?? null;
  }
  if (entryType === EntryType.lateral_inspection) {
    const row = await prisma.lateralInspection.findUnique({
      where: { id },
      select: { qcStatus: true },
    });
    return row?.qcStatus ?? null;
  }
  if (entryType === EntryType.branch_inspection) {
    const row = await prisma.branchInspection.findUnique({
      where: { id },
      select: { qcStatus: true },
    });
    return row?.qcStatus ?? null;
  }
  return null;
}

async function writeChildQcStatus(
  tx: PrismaTx,
  entryType: EntryType,
  id: number,
  qcStatus: QcStatus,
): Promise<void> {
  if (entryType === EntryType.mainline_inspection) {
    await tx.mainlineInspection.update({ where: { id }, data: { qcStatus } });
    return;
  }
  if (entryType === EntryType.lateral_inspection) {
    await tx.lateralInspection.update({ where: { id }, data: { qcStatus } });
    return;
  }
  if (entryType === EntryType.branch_inspection) {
    await tx.branchInspection.update({ where: { id }, data: { qcStatus } });
    return;
  }
}
