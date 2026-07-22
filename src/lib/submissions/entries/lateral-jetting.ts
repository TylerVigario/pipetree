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

export interface LateralJettingInput {
  propertyId: number;
  lateralId: string;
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

const lateralJettingInputSchema = z.object({
  propertyId: z.number().int().positive(),
  lateralId: z.string().min(1),
  passes: z.number().int().positive(),
  plugUsed: z.boolean(),
  resultCode: z.nativeEnum(ResultCode),
  pressurePsi: z.number().int().nonnegative().nullable(),
  flowGpm: z.number().int().nonnegative().nullable(),
  nozzleHead: z.nativeEnum(NozzleHead).nullable(),
}) satisfies z.ZodType<LateralJettingInput>;

export const lateralJettingCreateSchema = basePostWireSchema
  .extend({ lateralJetting: lateralJettingInputSchema })
  .superRefine((val, ctx) => {
    refineResultNotes(val.notes, val.lateralJetting.resultCode, ctx);
  });

export const lateralJettingPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const lateralJettingReadInclude = {
  property: true,
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.LateralJettingInclude;

export type LateralJettingRead = Prisma.LateralJettingGetPayload<{
  include: typeof lateralJettingReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createLateralJetting(
  tx: PrismaTx,
  args: BaseCreateFields & { input: LateralJettingInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.lateral_jetting,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.lateralJetting.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      lateralId: input.lateralId,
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

export async function updateLateralJetting(
  tx: PrismaTx,
  args: {
    entryId: number;
    base?: BasePatchFields;
    child?: Partial<LateralJettingInput>;
  },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.lateralJetting.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function lateralJettingSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.lateralJetting.findUnique({
      where: { id: entryId },
      select: {
        propertyId: true,
        lateralId: true,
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
    "lateralJetting.propertyId": childRow?.propertyId,
    "lateralJetting.lateralId": childRow?.lateralId,
    "lateralJetting.passes": childRow?.passes,
    "lateralJetting.plugUsed": childRow?.plugUsed,
    "lateralJetting.resultCode": childRow?.resultCode,
    "lateralJetting.pressurePsi": childRow?.pressurePsi,
    "lateralJetting.flowGpm": childRow?.flowGpm,
    "lateralJetting.nozzleHead": childRow?.nozzleHead,
  };
}
