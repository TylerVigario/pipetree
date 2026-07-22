/**
 * Typed per-entry HTTP surface for this entry type — detail (PATCH/DELETE).
 * Hard-delete cascades to the typed child + attachments via Prisma
 * onDelete: Cascade; the pre-delete audit snapshot is the surviving record.
 * Orchestration lives in `makeEntryDetailRoutes`; this supplies the per-type
 * descriptor. Session-only (PATCH + DELETE) — action entries don't accept
 * service tokens.
 *
 * Spec: docs/entry/entry-api-surface.md § "DELETE handler pattern (per type)".
 * Storage layer: docs/entry/entry-storage.md.
 */

import { makeEntryDetailRoutes } from "@/lib/api/entry-routes";
import { EntryType } from "@/lib/enum-metadata";
import {
  updateNote,
  notePatchSchema,
  noteReadInclude,
  noteSnapshot,
  type NoteInput,
} from "@/lib/submissions/entries/note";

export const { PATCH, DELETE } = makeEntryDetailRoutes<NoteInput>({
  entryType: EntryType.note,
  notFoundLabel: "Note",
  childBucket: "note",
  patchSchema: notePatchSchema,
  snapshotCurrent: noteSnapshot,
  read: (tx, id) => tx.note.findUnique({ where: { id }, include: noteReadInclude }),
  applyUpdate: updateNote,
  hasTaps: false,
  hasBranches: false,
});
