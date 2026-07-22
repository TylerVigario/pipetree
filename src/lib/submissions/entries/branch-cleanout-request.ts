import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import { EntryType, SurfaceType } from "@/lib/enum-metadata";
import { patchesSchema } from "@/lib/submissions/patches";
import {
  BaseCreateFields,
  BasePatchFields,
  PrismaTx,
  basePostWireSchema,
  baseEntryInclude,
  touchEntry,
} from "./shared";

// ============================================================================
// Shapes
// ============================================================================

export interface BranchCleanoutRequestInput {
  propertyId: number;
  lateralId: string;
  branchId: string;
  /** Inches. */
  lateralDepth: number;
  surfaceType: SurfaceType;
  reason: string;
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const branchCleanoutRequestInputSchema = z.object({
  propertyId: z.number().int().positive(),
  lateralId: z.string().min(1),
  branchId: z.string().min(1),
  lateralDepth: z.number().int().positive(),
  surfaceType: z.nativeEnum(SurfaceType),
  reason: z.string().min(1),
}) satisfies z.ZodType<BranchCleanoutRequestInput>;

export const branchCleanoutRequestCreateSchema = basePostWireSchema.extend({
  branchCleanoutRequest: branchCleanoutRequestInputSchema,
});

export const branchCleanoutRequestPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const branchCleanoutRequestReadInclude = {
  property: true,
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.BranchCleanoutRequestInclude;

export type BranchCleanoutRequestRead = Prisma.BranchCleanoutRequestGetPayload<{
  include: typeof branchCleanoutRequestReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createBranchCleanoutRequest(
  tx: PrismaTx,
  args: BaseCreateFields & { input: BranchCleanoutRequestInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.branch_cleanout_request,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.branchCleanoutRequest.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      lateralId: input.lateralId,
      branchId: input.branchId,
      lateralDepth: input.lateralDepth,
      surfaceType: input.surfaceType,
      reason: input.reason,
    },
  });

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateBranchCleanoutRequest(
  tx: PrismaTx,
  args: {
    entryId: number;
    base?: BasePatchFields;
    child?: Partial<BranchCleanoutRequestInput>;
  },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.branchCleanoutRequest.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function branchCleanoutRequestSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.branchCleanoutRequest.findUnique({
      where: { id: entryId },
      select: {
        propertyId: true,
        lateralId: true,
        branchId: true,
        lateralDepth: true,
        surfaceType: true,
        reason: true,
      },
    }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "branchCleanoutRequest.propertyId": childRow?.propertyId,
    "branchCleanoutRequest.lateralId": childRow?.lateralId,
    "branchCleanoutRequest.branchId": childRow?.branchId,
    "branchCleanoutRequest.lateralDepth": childRow?.lateralDepth,
    "branchCleanoutRequest.surfaceType": childRow?.surfaceType,
    "branchCleanoutRequest.reason": childRow?.reason,
  };
}
