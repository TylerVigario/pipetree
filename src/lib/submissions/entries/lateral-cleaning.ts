import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import { CleaningMethod, EntryType, ResultCode } from "@/lib/enum-metadata";
import { patchesSchema } from "@/lib/submissions/patches";
import {
  BaseCreateFields,
  BasePatchFields,
  PrismaTx,
  basePostWireSchema,
  baseEntryInclude,
  refineResultNotes,
  touchEntry,
} from "./shared";

// ============================================================================
// Shapes
// ============================================================================

export interface LateralCleaningInput {
  propertyId: number;
  lateralId: string;
  cleaningMethod: CleaningMethod;
  resultCode: ResultCode;
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const lateralCleaningInputSchema = z.object({
  propertyId: z.number().int().positive(),
  lateralId: z.string().min(1),
  cleaningMethod: z.nativeEnum(CleaningMethod),
  resultCode: z.nativeEnum(ResultCode),
}) satisfies z.ZodType<LateralCleaningInput>;

export const lateralCleaningCreateSchema = basePostWireSchema
  .extend({ lateralCleaning: lateralCleaningInputSchema })
  .superRefine((val, ctx) => {
    refineResultNotes(val.notes, val.lateralCleaning.resultCode, ctx);
  });

export const lateralCleaningPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const lateralCleaningReadInclude = {
  property: true,
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.LateralCleaningInclude;

export type LateralCleaningRead = Prisma.LateralCleaningGetPayload<{
  include: typeof lateralCleaningReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createLateralCleaning(
  tx: PrismaTx,
  args: BaseCreateFields & { input: LateralCleaningInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.lateral_cleaning,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.lateralCleaning.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      lateralId: input.lateralId,
      cleaningMethod: input.cleaningMethod,
      resultCode: input.resultCode,
    },
  });

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateLateralCleaning(
  tx: PrismaTx,
  args: {
    entryId: number;
    base?: BasePatchFields;
    child?: Partial<LateralCleaningInput>;
  },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.lateralCleaning.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function lateralCleaningSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.lateralCleaning.findUnique({
      where: { id: entryId },
      select: { propertyId: true, lateralId: true, cleaningMethod: true, resultCode: true },
    }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "lateralCleaning.propertyId": childRow?.propertyId,
    "lateralCleaning.lateralId": childRow?.lateralId,
    "lateralCleaning.cleaningMethod": childRow?.cleaningMethod,
    "lateralCleaning.resultCode": childRow?.resultCode,
  };
}
