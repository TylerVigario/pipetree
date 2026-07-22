import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import { AccessPointType, EntryType, PipeSystem } from "@/lib/enum-metadata";
import { patchesSchema, refineSewerOnlyPipeSystem } from "@/lib/submissions/patches";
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

export interface LateralJettingRequestInput {
  propertyId: number;
  lateralId: string;
  pipeSystem: PipeSystem;
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
  reason: string;
  dewatering?: boolean;
  plugRequired?: boolean;
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const lateralJettingRequestInputSchema = z
  .object({
    propertyId: z.number().int().positive(),
    lateralId: z.string().min(1),
    pipeSystem: z.literal(PipeSystem.sewer),
    fromType: z.nativeEnum(AccessPointType),
    fromId: z.string(),
    toType: z.nativeEnum(AccessPointType),
    toId: z.string(),
    reason: z.string().min(1),
    dewatering: z.boolean().default(false),
    plugRequired: z.boolean().default(false),
  })
  .superRefine(refineAccessPointPair) satisfies z.ZodType<LateralJettingRequestInput>;

export const lateralJettingRequestCreateSchema = basePostWireSchema.extend({
  lateralJettingRequest: lateralJettingRequestInputSchema,
});

export const lateralJettingRequestPatchSchema = z
  .object({
    patches: patchesSchema,
  })
  .superRefine((val, ctx) => refineSewerOnlyPipeSystem(val.patches, ctx));

// ============================================================================
// Read include + type
// ============================================================================

export const lateralJettingRequestReadInclude = {
  property: true,
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.LateralJettingRequestInclude;

export type LateralJettingRequestRead = Prisma.LateralJettingRequestGetPayload<{
  include: typeof lateralJettingRequestReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createLateralJettingRequest(
  tx: PrismaTx,
  args: BaseCreateFields & { input: LateralJettingRequestInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.lateral_jetting_request,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.lateralJettingRequest.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      lateralId: input.lateralId,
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

export async function updateLateralJettingRequest(
  tx: PrismaTx,
  args: {
    entryId: number;
    base?: BasePatchFields;
    child?: Partial<LateralJettingRequestInput>;
  },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.lateralJettingRequest.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function lateralJettingRequestSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.lateralJettingRequest.findUnique({
      where: { id: entryId },
      select: {
        propertyId: true,
        lateralId: true,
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
    "lateralJettingRequest.propertyId": childRow?.propertyId,
    "lateralJettingRequest.lateralId": childRow?.lateralId,
    "lateralJettingRequest.pipeSystem": childRow?.pipeSystem,
    "lateralJettingRequest.fromType": childRow?.fromType,
    "lateralJettingRequest.fromId": childRow?.fromId,
    "lateralJettingRequest.toType": childRow?.toType,
    "lateralJettingRequest.toId": childRow?.toId,
    "lateralJettingRequest.reason": childRow?.reason,
    "lateralJettingRequest.dewatering": childRow?.dewatering,
    "lateralJettingRequest.plugRequired": childRow?.plugRequired,
  };
}
