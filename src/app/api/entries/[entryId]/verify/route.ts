import prisma from "@/lib/db";
import { withApiContext, policies, type RouteContext } from "@/lib/api/with-api-context";
import { respond } from "@/lib/api/respond";
import { badRequest, notFound, zodError } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { EntryType, EntryTypeMeta, EventAction, EventTargetType } from "@/lib/enum-metadata";
import { verifySchema, verifyResponseSchema } from "@/lib/schemas/entry-actions";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { notifySubmissionChange } from "@/lib/realtime/notify";
import { touchEntry, type PrismaTx } from "@/lib/submissions/entries/shared";

type VerifyStep = "videoReceived" | "mapUpdated";

const STEP_COLUMNS: Record<VerifyStep, { by: string; at: string }> = {
  videoReceived: { by: "videoReceivedBy", at: "videoReceivedAt" },
  mapUpdated: { by: "mapUpdatedBy", at: "mapUpdatedAt" },
};

interface VerifyRow {
  id: number;
  videoReceivedBy: number | null;
  videoReceivedAt: Date | null;
  mapUpdatedBy: number | null;
  mapUpdatedAt: Date | null;
}

const VERIFY_SELECT = {
  id: true,
  videoReceivedBy: true,
  videoReceivedAt: true,
  mapUpdatedBy: true,
  mapUpdatedAt: true,
} as const;

export const PATCH = withApiContext<{ entryId: string }>(policies.pmOnly, verifyEntry);

async function verifyEntry({
  request,
  ctx,
  params,
}: RouteContext<{ entryId: string }>): Promise<Response> {
  const entryId = parseId(params.entryId);
  if (!entryId) return notFound("Entry");

  const raw: unknown = await request.json().catch(() => null);
  const result = verifySchema.safeParse(raw);
  if (!result.success) return zodError(result);

  const { step, completed } = result.data;

  const entry = await prisma.submissionEntry.findUnique({
    where: { id: entryId },
    select: { id: true, entryType: true, submissionId: true },
  });

  if (!entry) return notFound("Entry");

  if (EntryTypeMeta[entry.entryType].category !== "inspection") {
    return badRequest("Verification is only for inspection entries");
  }

  const cols = STEP_COLUMNS[step];
  const updateData: Record<string, unknown> = {};

  if (completed) {
    updateData[cols.by] = ctx.userId;
    updateData[cols.at] = new Date();
  } else {
    updateData[cols.by] = null;
    updateData[cols.at] = null;
  }

  const eventContext = await currentContext(ctx, request);

  // Atomic: write the verification step on the typed child, bump
  // base updatedAt so peer-device polls detect the PM action, and
  // record the audit event — all in one tx so any failure rolls
  // back the verification flag along with the audit row.
  const updated = await prisma.$transaction(async (tx) => {
    const row = await writeChildVerify(tx, entry.entryType, entryId, updateData);
    await touchEntry(tx, entryId);
    await recordEvent({
      client: tx,
      action:
        step === "videoReceived"
          ? EventAction.submission_entry_video_received
          : EventAction.submission_entry_map_updated,
      target: { type: EventTargetType.submission_entry, id: entryId },
      payload: { completed },
      ...eventContext,
    });
    return row;
  });

  notifySubmissionChange(entry.submissionId);
  return respond(verifyResponseSchema, updated);
}

async function writeChildVerify(
  tx: PrismaTx,
  entryType: EntryType,
  id: number,
  data: Record<string, unknown>,
): Promise<VerifyRow> {
  if (entryType === EntryType.mainline_inspection) {
    return tx.mainlineInspection.update({
      where: { id },
      data: data,
      select: VERIFY_SELECT,
    });
  }
  if (entryType === EntryType.lateral_inspection) {
    return tx.lateralInspection.update({
      where: { id },
      data: data,
      select: VERIFY_SELECT,
    });
  }
  if (entryType === EntryType.branch_inspection) {
    return tx.branchInspection.update({
      where: { id },
      data: data,
      select: VERIFY_SELECT,
    });
  }
  // Defense-in-depth — caller already filters via
  // EntryTypeMeta[entryType].category === "inspection", but explicit
  // checks here mean a future filter loosening would error loudly
  // instead of silently routing to branchInspection.
  throw new Error(`writeChildVerify: unexpected entryType ${entryType}`);
}
