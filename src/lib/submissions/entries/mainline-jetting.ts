import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import {
  AccessPointType,
  EntryType,
  NozzleHead,
  PipeSystem,
  ResultCode,
} from "@/lib/enum-metadata";
import { patchesSchema } from "@/lib/submissions/patches";
import {
  BaseCreateFields,
  BasePatchFields,
  PrismaTx,
  basePostWireSchema,
  baseEntryInclude,
  refineAccessPointPair,
  refineResultNotes,
  touchEntry,
} from "./shared";

// ============================================================================
// Shapes
// ============================================================================

export interface MainlineJettingInput {
  pipeSystem: PipeSystem;
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
  passes: number;
  plugUsed: boolean;
  resultCode: ResultCode;
  pressurePsi: number | null;
  flowGpm: number | null;
  nozzleHead: NozzleHead | null;
}

export type MainlineJettingPatch = Partial<MainlineJettingInput>;

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const mainlineJettingInputSchema = z
  .object({
    pipeSystem: z.nativeEnum(PipeSystem),
    fromType: z.nativeEnum(AccessPointType),
    fromId: z.string(),
    toType: z.nativeEnum(AccessPointType),
    toId: z.string(),
    passes: z.number().int().positive(),
    plugUsed: z.boolean(),
    resultCode: z.nativeEnum(ResultCode),
    pressurePsi: z.number().int().nonnegative().nullable(),
    flowGpm: z.number().int().nonnegative().nullable(),
    nozzleHead: z.nativeEnum(NozzleHead).nullable(),
  })
  .superRefine(refineAccessPointPair) satisfies z.ZodType<MainlineJettingInput>;

export const mainlineJettingCreateSchema = basePostWireSchema
  .extend({ mainlineJetting: mainlineJettingInputSchema })
  .superRefine((val, ctx) => {
    refineResultNotes(val.notes, val.mainlineJetting.resultCode, ctx);
  });

export const mainlineJettingPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const mainlineJettingReadInclude = {
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.MainlineJettingInclude;

export type MainlineJettingRead = Prisma.MainlineJettingGetPayload<{
  include: typeof mainlineJettingReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createMainlineJetting(
  tx: PrismaTx,
  args: BaseCreateFields & { input: MainlineJettingInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.mainline_jetting,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.mainlineJetting.create({
    data: {
      id: entry.id,
      pipeSystem: input.pipeSystem,
      fromType: input.fromType,
      fromId: input.fromId,
      toType: input.toType,
      toId: input.toId,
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

export async function updateMainlineJetting(
  tx: PrismaTx,
  args: { entryId: number; base?: BasePatchFields; child?: MainlineJettingPatch },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.mainlineJetting.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function mainlineJettingSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.mainlineJetting.findUnique({
      where: { id: entryId },
      select: {
        pipeSystem: true,
        fromType: true,
        fromId: true,
        toType: true,
        toId: true,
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
    "mainlineJetting.pipeSystem": childRow?.pipeSystem,
    "mainlineJetting.fromType": childRow?.fromType,
    "mainlineJetting.fromId": childRow?.fromId,
    "mainlineJetting.toType": childRow?.toType,
    "mainlineJetting.toId": childRow?.toId,
    "mainlineJetting.passes": childRow?.passes,
    "mainlineJetting.plugUsed": childRow?.plugUsed,
    "mainlineJetting.resultCode": childRow?.resultCode,
    "mainlineJetting.pressurePsi": childRow?.pressurePsi,
    "mainlineJetting.flowGpm": childRow?.flowGpm,
    "mainlineJetting.nozzleHead": childRow?.nozzleHead,
  };
}
