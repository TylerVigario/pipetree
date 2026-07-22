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
import {
  createAddressNote,
  addressNoteCreateSchema,
  addressNoteReadInclude,
} from "@/lib/submissions/entries/address-note";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.address_note,
  typeName: "address_note",
  schema: addressNoteCreateSchema,
  extractInput: (data) => data.addressNote,
  create: createAddressNote,
  read: (tx, id) => tx.addressNote.findUnique({ where: { id }, include: addressNoteReadInclude }),
});
