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

export interface LateralCleanoutInstallInput {
  propertyId: number;
  lateralId: string;
  installLocation: string;
  /** Inches. Optional. */
  depth: number | null;
  materials: string;
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const lateralCleanoutInstallInputSchema = z.object({
  propertyId: z.number().int().positive(),
  lateralId: z.string().min(1),
  installLocation: z.string().min(1),
  depth: z.number().int().nullable(),
  materials: z.string().min(1),
}) satisfies z.ZodType<LateralCleanoutInstallInput>;

export const lateralCleanoutInstallCreateSchema = basePostWireSchema.extend({
  lateralCleanoutInstall: lateralCleanoutInstallInputSchema,
});

export const lateralCleanoutInstallPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const lateralCleanoutInstallReadInclude = {
  property: true,
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.LateralCleanoutInstallInclude;

export type LateralCleanoutInstallRead = Prisma.LateralCleanoutInstallGetPayload<{
  include: typeof lateralCleanoutInstallReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createLateralCleanoutInstall(
  tx: PrismaTx,
  args: BaseCreateFields & { input: LateralCleanoutInstallInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.lateral_cleanout_install,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.lateralCleanoutInstall.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      lateralId: input.lateralId,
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

export async function updateLateralCleanoutInstall(
  tx: PrismaTx,
  args: {
    entryId: number;
    base?: BasePatchFields;
    child?: Partial<LateralCleanoutInstallInput>;
  },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.lateralCleanoutInstall.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function lateralCleanoutInstallSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.lateralCleanoutInstall.findUnique({
      where: { id: entryId },
      select: {
        propertyId: true,
        lateralId: true,
        installLocation: true,
        depth: true,
        materials: true,
      },
    }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "lateralCleanoutInstall.propertyId": childRow?.propertyId,
    "lateralCleanoutInstall.lateralId": childRow?.lateralId,
    "lateralCleanoutInstall.installLocation": childRow?.installLocation,
    "lateralCleanoutInstall.depth": childRow?.depth,
    "lateralCleanoutInstall.materials": childRow?.materials,
  };
}
