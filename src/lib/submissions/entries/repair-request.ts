import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import { EntryType } from "@/lib/enum-metadata";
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

export interface RepairRequestInput {
  /** What broke (e.g. "Aries launcher"). */
  equipmentAffected: string;
  /** What's wrong with it. */
  description: string;
}

export type RepairRequestPatch = Partial<RepairRequestInput>;

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const repairRequestInputSchema = z.object({
  equipmentAffected: z.string().min(1),
  description: z.string().min(1),
}) satisfies z.ZodType<RepairRequestInput>;

export const repairRequestCreateSchema = basePostWireSchema.extend({
  repairRequest: repairRequestInputSchema,
});

export const repairRequestPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const repairRequestReadInclude = {
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.RepairRequestInclude;

export type RepairRequestRead = Prisma.RepairRequestGetPayload<{
  include: typeof repairRequestReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createRepairRequest(
  tx: PrismaTx,
  args: BaseCreateFields & { input: RepairRequestInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.repair_request,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.repairRequest.create({
    data: {
      id: entry.id,
      equipmentAffected: input.equipmentAffected,
      description: input.description,
    },
  });

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateRepairRequest(
  tx: PrismaTx,
  args: { entryId: number; base?: BasePatchFields; child?: RepairRequestPatch },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.repairRequest.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function repairRequestSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.repairRequest.findUnique({
      where: { id: entryId },
      select: { equipmentAffected: true, description: true },
    }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "repairRequest.equipmentAffected": childRow?.equipmentAffected,
    "repairRequest.description": childRow?.description,
  };
}
