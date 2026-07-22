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

export interface BranchJettingRequestInput {
  propertyId: number;
  lateralId: string;
  branchId: string;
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

const branchJettingRequestInputSchema = z
  .object({
    propertyId: z.number().int().positive(),
    lateralId: z.string().min(1),
    branchId: z.string().min(1),
    pipeSystem: z.literal(PipeSystem.sewer),
    fromType: z.nativeEnum(AccessPointType),
    fromId: z.string(),
    toType: z.nativeEnum(AccessPointType),
    toId: z.string(),
    reason: z.string().min(1),
    dewatering: z.boolean().default(false),
    plugRequired: z.boolean().default(false),
  })
  .superRefine(refineAccessPointPair) satisfies z.ZodType<BranchJettingRequestInput>;

export const branchJettingRequestCreateSchema = basePostWireSchema.extend({
  branchJettingRequest: branchJettingRequestInputSchema,
});

export const branchJettingRequestPatchSchema = z
  .object({
    patches: patchesSchema,
  })
  .superRefine((val, ctx) => refineSewerOnlyPipeSystem(val.patches, ctx));

// ============================================================================
// Read include + type
// ============================================================================

export const branchJettingRequestReadInclude = {
  property: true,
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.BranchJettingRequestInclude;

export type BranchJettingRequestRead = Prisma.BranchJettingRequestGetPayload<{
  include: typeof branchJettingRequestReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createBranchJettingRequest(
  tx: PrismaTx,
  args: BaseCreateFields & { input: BranchJettingRequestInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.branch_jetting_request,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.branchJettingRequest.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      lateralId: input.lateralId,
      branchId: input.branchId,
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

export async function updateBranchJettingRequest(
  tx: PrismaTx,
  args: {
    entryId: number;
    base?: BasePatchFields;
    child?: Partial<BranchJettingRequestInput>;
  },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.branchJettingRequest.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function branchJettingRequestSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.branchJettingRequest.findUnique({
      where: { id: entryId },
      select: {
        propertyId: true,
        lateralId: true,
        branchId: true,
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
    "branchJettingRequest.propertyId": childRow?.propertyId,
    "branchJettingRequest.lateralId": childRow?.lateralId,
    "branchJettingRequest.branchId": childRow?.branchId,
    "branchJettingRequest.pipeSystem": childRow?.pipeSystem,
    "branchJettingRequest.fromType": childRow?.fromType,
    "branchJettingRequest.fromId": childRow?.fromId,
    "branchJettingRequest.toType": childRow?.toType,
    "branchJettingRequest.toId": childRow?.toId,
    "branchJettingRequest.reason": childRow?.reason,
    "branchJettingRequest.dewatering": childRow?.dewatering,
    "branchJettingRequest.plugRequired": childRow?.plugRequired,
  };
}
