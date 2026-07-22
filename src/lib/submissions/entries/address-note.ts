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

export interface AddressNoteInput {
  propertyId: number;
  text: string;
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const addressNoteInputSchema = z.object({
  propertyId: z.number().int().positive(),
  text: z.string().min(1),
}) satisfies z.ZodType<AddressNoteInput>;

export const addressNoteCreateSchema = basePostWireSchema.extend({
  addressNote: addressNoteInputSchema,
});

export const addressNotePatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const addressNoteReadInclude = {
  property: true,
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.AddressNoteInclude;

export type AddressNoteRead = Prisma.AddressNoteGetPayload<{
  include: typeof addressNoteReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createAddressNote(
  tx: PrismaTx,
  args: BaseCreateFields & { input: AddressNoteInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.address_note,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.addressNote.create({
    data: { id: entry.id, propertyId: input.propertyId, text: input.text },
  });

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateAddressNote(
  tx: PrismaTx,
  args: {
    entryId: number;
    base?: BasePatchFields;
    child?: Partial<AddressNoteInput>;
  },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.addressNote.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function addressNoteSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.addressNote.findUnique({
      where: { id: entryId },
      select: { propertyId: true, text: true },
    }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "addressNote.propertyId": childRow?.propertyId,
    "addressNote.text": childRow?.text,
  };
}
