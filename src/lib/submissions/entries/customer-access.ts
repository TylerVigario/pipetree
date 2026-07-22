import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import { AccessOutcome, EntryType } from "@/lib/enum-metadata";
import { patchesSchema } from "@/lib/submissions/patches";
import {
  TIMEZONE,
  localDateTimeToInstant,
  localDateTimeStringToInstant,
  toCalendarDateString,
  formatInstantTimeInput,
  formatInstantDateTimeInput,
} from "@/lib/timezone";
import {
  BaseCreateFields,
  BasePatchFields,
  PrismaTx,
  attemptTimeSchema,
  basePostWireSchema,
  baseEntryInclude,
  refineScheduledAccess,
  scheduledReturnSchema,
  touchEntry,
} from "./shared";

// ============================================================================
// Shapes
// ============================================================================

export interface CustomerAccessInput {
  propertyId: number;
  /** Wall-clock time-of-day of the attempt, `HH:mm`, on the submission's
   *  work-day. The operator enters civil time; the *server* resolves it to the
   *  stored `attemptedAt` instant in the operating zone, because only the
   *  server authoritatively knows `APP_TIMEZONE`. The client never computes
   *  the instant (see docs/entry/entry-storage.md, attemptedAt). */
  attemptTime: string;
  outcome: AccessOutcome;
  /** Local wall-clock `YYYY-MM-DDTHH:mm` (a `<input type="datetime-local">`
   *  value), or null. Required when outcome = AccessOutcome.scheduled (along
   *  with contactName + contactPhone — `refineScheduledAccess` in shared.ts
   *  enforces all three for that outcome). Server resolves it to the stored
   *  `scheduledReturn` instant in the operating zone. */
  scheduledReturn: string | null;
  contactName: string | null;
  contactPhone: string | null;
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const customerAccessInputSchema = z
  .object({
    propertyId: z.number().int().positive(),
    attemptTime: attemptTimeSchema,
    outcome: z.nativeEnum(AccessOutcome),
    scheduledReturn: scheduledReturnSchema,
    contactName: z.string().nullable(),
    contactPhone: z.string().nullable(),
  })
  .superRefine(refineScheduledAccess) satisfies z.ZodType<CustomerAccessInput>;

export const customerAccessCreateSchema = basePostWireSchema.extend({
  customerAccess: customerAccessInputSchema,
});

export const customerAccessPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================
//
// `outcome` is now an enum column on the row itself — no relation to
// include. `property` stays as a relation include.

export const customerAccessReadInclude = {
  property: true,
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.CustomerAccessInclude;

export type CustomerAccessRead = Prisma.CustomerAccessGetPayload<{
  include: typeof customerAccessReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createCustomerAccess(
  tx: PrismaTx,
  args: BaseCreateFields & { input: CustomerAccessInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  // The operator's wall-clock time-of-day is anchored to the submission's
  // work-day; resolve both to instants here, in the operating zone the server
  // owns. The client sends only civil time (see CustomerAccessInput).
  const submission = await tx.submission.findUnique({
    where: { id: submissionId },
    select: { workDate: true },
  });
  if (!submission) throw new Error(`Submission ${submissionId} not found`);
  const workDay = toCalendarDateString(submission.workDate);

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.customer_access,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.customerAccess.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      attemptedAt: localDateTimeToInstant(workDay, input.attemptTime),
      outcome: input.outcome,
      scheduledReturn: input.scheduledReturn
        ? localDateTimeStringToInstant(input.scheduledReturn)
        : null,
      contactName: input.contactName,
      contactPhone: input.contactPhone,
    },
  });

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateCustomerAccess(
  tx: PrismaTx,
  args: {
    entryId: number;
    base?: BasePatchFields;
    child?: Partial<CustomerAccessInput>;
  },
): Promise<void> {
  const { entryId, base, child } = args;

  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  const childData: Record<string, unknown> = {};
  if (child) {
    const { attemptTime, scheduledReturn, ...rest } = child;
    Object.assign(childData, rest);
    if (attemptTime !== undefined) {
      // Re-anchor the edited time-of-day to this entry's work-day, in the
      // operating zone — same server-owns rule as create.
      const row = await tx.submissionEntry.findUnique({
        where: { id: entryId },
        select: { submission: { select: { workDate: true } } },
      });
      if (!row) throw new Error(`Submission entry ${entryId} not found`);
      childData.attemptedAt = localDateTimeToInstant(
        toCalendarDateString(row.submission.workDate),
        attemptTime,
      );
    }
    if (scheduledReturn !== undefined) {
      childData.scheduledReturn = scheduledReturn
        ? localDateTimeStringToInstant(scheduledReturn)
        : null;
    }
  }
  if (Object.keys(childData).length > 0) {
    await tx.customerAccess.update({ where: { id: entryId }, data: childData });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. The wire carries the
 *  operator's *wall-clock* values (`attemptTime` HH:mm, `scheduledReturn` as a
 *  local datetime-local string), so the snapshot formats the stored instants
 *  back to those same forms in the operating zone — the client's optimistic-
 *  lock `from` is the wall-clock it's showing, so the snapshot must match it. */
export async function customerAccessSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.customerAccess.findUnique({
      where: { id: entryId },
      select: {
        propertyId: true,
        attemptedAt: true,
        outcome: true,
        scheduledReturn: true,
        contactName: true,
        contactPhone: true,
      },
    }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "customerAccess.propertyId": childRow?.propertyId,
    "customerAccess.attemptTime": childRow
      ? formatInstantTimeInput(childRow.attemptedAt, TIMEZONE)
      : undefined,
    "customerAccess.outcome": childRow?.outcome,
    "customerAccess.scheduledReturn": childRow?.scheduledReturn
      ? formatInstantDateTimeInput(childRow.scheduledReturn, TIMEZONE)
      : null,
    "customerAccess.contactName": childRow?.contactName,
    "customerAccess.contactPhone": childRow?.contactPhone,
  };
}
