import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import { EntryType, NozzleHead, ResultCode } from "@/lib/enum-metadata";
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

export interface BranchJettingInput {
  propertyId: number;
  lateralId: string;
  branchId: string;
  passes: number;
  plugUsed: boolean;
  resultCode: ResultCode;
  pressurePsi: number | null;
  flowGpm: number | null;
  nozzleHead: NozzleHead | null;
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const branchJettingInputSchema = z.object({
  propertyId: z.number().int().positive(),
  lateralId: z.string().min(1),
  branchId: z.string().min(1),
  passes: z.number().int().positive(),
  plugUsed: z.boolean(),
  resultCode: z.nativeEnum(ResultCode),
  pressurePsi: z.number().int().nonnegative().nullable(),
  flowGpm: z.number().int().nonnegative().nullable(),
  nozzleHead: z.nativeEnum(NozzleHead).nullable(),
}) satisfies z.ZodType<BranchJettingInput>;

export const branchJettingCreateSchema = basePostWireSchema
  .extend({ branchJetting: branchJettingInputSchema })
  .superRefine((val, ctx) => {
    refineResultNotes(val.notes, val.branchJetting.resultCode, ctx);
  });

export const branchJettingPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const branchJettingReadInclude = {
  property: true,
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.BranchJettingInclude;

export type BranchJettingRead = Prisma.BranchJettingGetPayload<{
  include: typeof branchJettingReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createBranchJetting(
  tx: PrismaTx,
  args: BaseCreateFields & { input: BranchJettingInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.branch_jetting,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.branchJetting.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      lateralId: input.lateralId,
      branchId: input.branchId,
      passes: input.passes,
      plugUsed: input.plugUsed,
      resultCode: input.resultCode,
      pressurePsi: input.pressurePsi,
      flowGpm: input.flowGpm,
      nozzleHead: input.nozzleHead,
    },
  });

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateBranchJetting(
  tx: PrismaTx,
  args: {
    entryId: number;
    base?: BasePatchFields;
    child?: Partial<BranchJettingInput>;
  },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.branchJetting.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function branchJettingSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.branchJetting.findUnique({
      where: { id: entryId },
      select: {
        propertyId: true,
        lateralId: true,
        branchId: true,
        passes: true,
        plugUsed: true,
        resultCode: true,
        pressurePsi: true,
        flowGpm: true,
        nozzleHead: true,
      },
    }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "branchJetting.propertyId": childRow?.propertyId,
    "branchJetting.lateralId": childRow?.lateralId,
    "branchJetting.branchId": childRow?.branchId,
    "branchJetting.passes": childRow?.passes,
    "branchJetting.plugUsed": childRow?.plugUsed,
    "branchJetting.resultCode": childRow?.resultCode,
    "branchJetting.pressurePsi": childRow?.pressurePsi,
    "branchJetting.flowGpm": childRow?.flowGpm,
    "branchJetting.nozzleHead": childRow?.nozzleHead,
  };
}
