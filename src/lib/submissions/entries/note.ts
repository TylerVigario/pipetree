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

export interface NoteInput {
  text: string;
}

export type NotePatch = Partial<NoteInput>;

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const noteInputSchema = z.object({
  text: z.string().min(1),
}) satisfies z.ZodType<NoteInput>;

export const noteCreateSchema = basePostWireSchema.extend({
  note: noteInputSchema,
});

export const notePatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const noteReadInclude = {
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.NoteInclude;

export type NoteRead = Prisma.NoteGetPayload<{
  include: typeof noteReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createNote(
  tx: PrismaTx,
  args: BaseCreateFields & { input: NoteInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.note,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.note.create({ data: { id: entry.id, text: input.text } });

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateNote(
  tx: PrismaTx,
  args: { entryId: number; base?: BasePatchFields; child?: NotePatch },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && child.text !== undefined) {
    await tx.note.update({ where: { id: entryId }, data: { text: child.text } });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function noteSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.note.findUnique({ where: { id: entryId }, select: { text: true } }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "note.text": childRow?.text,
  };
}
