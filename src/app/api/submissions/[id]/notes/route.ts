/**
 * Typed per-entry HTTP surface for this entry type.
 *
 * Spec: docs/entry/entry-api-surface.md (20 types × 3 verbs). Orchestration
 * lives in `makeEntryCollectionRoute`; this supplies the per-type descriptor.
 * Session-only — action entries don't accept service tokens (only the three
 * inspection endpoints do; see § "Service tokens").
 */

import { makeEntryCollectionRoute } from "@/lib/api/entry-routes";
import { EntryType } from "@/lib/enum-metadata";
import { createNote, noteCreateSchema, noteReadInclude } from "@/lib/submissions/entries/note";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.note,
  typeName: "note",
  schema: noteCreateSchema,
  extractInput: (data) => data.note,
  create: createNote,
  read: (tx, id) => tx.note.findUnique({ where: { id }, include: noteReadInclude }),
});
