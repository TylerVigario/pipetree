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

export interface BranchCleaningInput {
  propertyId: number;
  lateralId: string;
  branchId: string;
  cleaningMethod: CleaningMethod;
  resultCode: ResultCode;
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const branchCleaningInputSchema = z.object({
  propertyId: z.number().int().positive(),
  lateralId: z.string().min(1),
  branchId: z.string().min(1),
  cleaningMethod: z.nativeEnum(CleaningMethod),
  resultCode: z.nativeEnum(ResultCode),
}) satisfies z.ZodType<BranchCleaningInput>;

export const branchCleaningCreateSchema = basePostWireSchema
  .extend({ branchCleaning: branchCleaningInputSchema })
  .superRefine((val, ctx) => {
    refineResultNotes(val.notes, val.branchCleaning.resultCode, ctx);
  });

export const branchCleaningPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const branchCleaningReadInclude = {
  property: true,
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.BranchCleaningInclude;

export type BranchCleaningRead = Prisma.BranchCleaningGetPayload<{
  include: typeof branchCleaningReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createBranchCleaning(
  tx: PrismaTx,
  args: BaseCreateFields & { input: BranchCleaningInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.branch_cleaning,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.branchCleaning.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      lateralId: input.lateralId,
      branchId: input.branchId,
      cleaningMethod: input.cleaningMethod,
      resultCode: input.resultCode,
    },
  });

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateBranchCleaning(
  tx: PrismaTx,
  args: {
    entryId: number;
    base?: BasePatchFields;
    child?: Partial<BranchCleaningInput>;
  },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.branchCleaning.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function branchCleaningSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.branchCleaning.findUnique({
      where: { id: entryId },
      select: {
        propertyId: true,
        lateralId: true,
        branchId: true,
        cleaningMethod: true,
        resultCode: true,
      },
    }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "branchCleaning.propertyId": childRow?.propertyId,
    "branchCleaning.lateralId": childRow?.lateralId,
    "branchCleaning.branchId": childRow?.branchId,
    "branchCleaning.cleaningMethod": childRow?.cleaningMethod,
    "branchCleaning.resultCode": childRow?.resultCode,
  };
}
