import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import { AccessPointType, EntryType, PipeSystem } from "@/lib/enum-metadata";
import { patchesSchema } from "@/lib/submissions/patches";
import {
  BaseCreateFields,
  BasePatchFields,
  PrismaTx,
  basePostWireSchema,
  baseEntryInclude,
  refineAccessPointPair,
  touchEntry,
} from "./shared";

// ============================================================================
// Shapes
// ============================================================================

export interface MainlineJettingRequestInput {
  pipeSystem: PipeSystem;
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
  reason: string;
  dewatering?: boolean;
  plugRequired?: boolean;
}

export type MainlineJettingRequestPatch = Partial<MainlineJettingRequestInput>;

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const mainlineJettingRequestInputSchema = z
  .object({
    pipeSystem: z.nativeEnum(PipeSystem),
    fromType: z.nativeEnum(AccessPointType),
    fromId: z.string(),
    toType: z.nativeEnum(AccessPointType),
    toId: z.string(),
    reason: z.string().min(1),
    dewatering: z.boolean().default(false),
    plugRequired: z.boolean().default(false),
  })
  .superRefine(refineAccessPointPair) satisfies z.ZodType<MainlineJettingRequestInput>;

export const mainlineJettingRequestCreateSchema = basePostWireSchema.extend({
  mainlineJettingRequest: mainlineJettingRequestInputSchema,
});

export const mainlineJettingRequestPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const mainlineJettingRequestReadInclude = {
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.MainlineJettingRequestInclude;

export type MainlineJettingRequestRead = Prisma.MainlineJettingRequestGetPayload<{
  include: typeof mainlineJettingRequestReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createMainlineJettingRequest(
  tx: PrismaTx,
  args: BaseCreateFields & { input: MainlineJettingRequestInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.mainline_jetting_request,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.mainlineJettingRequest.create({
    data: {
      id: entry.id,
      pipeSystem: input.pipeSystem,
      fromType: input.fromType,
      fromId: input.fromId,
      toType: input.toType,
      toId: input.toId,
      reason: input.reason,
      dewatering: input.dewatering,
      plugRequired: input.plugRequired,
    },
  });

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateMainlineJettingRequest(
  tx: PrismaTx,
  args: { entryId: number; base?: BasePatchFields; child?: MainlineJettingRequestPatch },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.mainlineJettingRequest.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function mainlineJettingRequestSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.mainlineJettingRequest.findUnique({
      where: { id: entryId },
      select: {
        pipeSystem: true,
        fromType: true,
        fromId: true,
        toType: true,
        toId: true,
        reason: true,
        dewatering: true,
        plugRequired: true,
      },
    }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "mainlineJettingRequest.pipeSystem": childRow?.pipeSystem,
    "mainlineJettingRequest.fromType": childRow?.fromType,
    "mainlineJettingRequest.fromId": childRow?.fromId,
    "mainlineJettingRequest.toType": childRow?.toType,
    "mainlineJettingRequest.toId": childRow?.toId,
    "mainlineJettingRequest.reason": childRow?.reason,
    "mainlineJettingRequest.dewatering": childRow?.dewatering,
    "mainlineJettingRequest.plugRequired": childRow?.plugRequired,
  };
}
