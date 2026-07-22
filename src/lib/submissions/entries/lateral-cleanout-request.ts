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

export interface LateralCleanoutRequestInput {
  propertyId: number;
  lateralId: string;
  /** Inches. */
  lateralDepth: number;
  surfaceType: SurfaceType;
  reason: string;
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const lateralCleanoutRequestInputSchema = z.object({
  propertyId: z.number().int().positive(),
  lateralId: z.string().min(1),
  lateralDepth: z.number().int().positive(),
  surfaceType: z.nativeEnum(SurfaceType),
  reason: z.string().min(1),
}) satisfies z.ZodType<LateralCleanoutRequestInput>;

export const lateralCleanoutRequestCreateSchema = basePostWireSchema.extend({
  lateralCleanoutRequest: lateralCleanoutRequestInputSchema,
});

export const lateralCleanoutRequestPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const lateralCleanoutRequestReadInclude = {
  property: true,
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.LateralCleanoutRequestInclude;

export type LateralCleanoutRequestRead = Prisma.LateralCleanoutRequestGetPayload<{
  include: typeof lateralCleanoutRequestReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createLateralCleanoutRequest(
  tx: PrismaTx,
  args: BaseCreateFields & { input: LateralCleanoutRequestInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.lateral_cleanout_request,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.lateralCleanoutRequest.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      lateralId: input.lateralId,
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

export async function updateLateralCleanoutRequest(
  tx: PrismaTx,
  args: {
    entryId: number;
    base?: BasePatchFields;
    child?: Partial<LateralCleanoutRequestInput>;
  },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.lateralCleanoutRequest.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function lateralCleanoutRequestSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.lateralCleanoutRequest.findUnique({
      where: { id: entryId },
      select: {
        propertyId: true,
        lateralId: true,
        lateralDepth: true,
        surfaceType: true,
        reason: true,
      },
    }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "lateralCleanoutRequest.propertyId": childRow?.propertyId,
    "lateralCleanoutRequest.lateralId": childRow?.lateralId,
    "lateralCleanoutRequest.lateralDepth": childRow?.lateralDepth,
    "lateralCleanoutRequest.surfaceType": childRow?.surfaceType,
    "lateralCleanoutRequest.reason": childRow?.reason,
  };
}
