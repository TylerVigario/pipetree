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

export interface BranchCleanoutInstallInput {
  propertyId: number;
  lateralId: string;
  branchId: string;
  installLocation: string;
  /** Inches. Optional. */
  depth: number | null;
  materials: string;
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const branchCleanoutInstallInputSchema = z.object({
  propertyId: z.number().int().positive(),
  lateralId: z.string().min(1),
  branchId: z.string().min(1),
  installLocation: z.string().min(1),
  depth: z.number().int().nullable(),
  materials: z.string().min(1),
}) satisfies z.ZodType<BranchCleanoutInstallInput>;

export const branchCleanoutInstallCreateSchema = basePostWireSchema.extend({
  branchCleanoutInstall: branchCleanoutInstallInputSchema,
});

export const branchCleanoutInstallPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const branchCleanoutInstallReadInclude = {
  property: true,
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.BranchCleanoutInstallInclude;

export type BranchCleanoutInstallRead = Prisma.BranchCleanoutInstallGetPayload<{
  include: typeof branchCleanoutInstallReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createBranchCleanoutInstall(
  tx: PrismaTx,
  args: BaseCreateFields & { input: BranchCleanoutInstallInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.branch_cleanout_install,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.branchCleanoutInstall.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      lateralId: input.lateralId,
      branchId: input.branchId,
      installLocation: input.installLocation,
      depth: input.depth,
      materials: input.materials,
    },
  });

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateBranchCleanoutInstall(
  tx: PrismaTx,
  args: {
    entryId: number;
    base?: BasePatchFields;
    child?: Partial<BranchCleanoutInstallInput>;
  },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.branchCleanoutInstall.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function branchCleanoutInstallSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.branchCleanoutInstall.findUnique({
      where: { id: entryId },
      select: {
        propertyId: true,
        lateralId: true,
        branchId: true,
        installLocation: true,
        depth: true,
        materials: true,
      },
    }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "branchCleanoutInstall.propertyId": childRow?.propertyId,
    "branchCleanoutInstall.lateralId": childRow?.lateralId,
    "branchCleanoutInstall.branchId": childRow?.branchId,
    "branchCleanoutInstall.installLocation": childRow?.installLocation,
    "branchCleanoutInstall.depth": childRow?.depth,
    "branchCleanoutInstall.materials": childRow?.materials,
  };
}
