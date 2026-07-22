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
  updateAddressNote,
  addressNotePatchSchema,
  addressNoteReadInclude,
  addressNoteSnapshot,
  type AddressNoteInput,
} from "@/lib/submissions/entries/address-note";

export const { PATCH, DELETE } = makeEntryDetailRoutes<AddressNoteInput>({
  entryType: EntryType.address_note,
  notFoundLabel: "Address note",
  childBucket: "addressNote",
  patchSchema: addressNotePatchSchema,
  snapshotCurrent: addressNoteSnapshot,
  read: (tx, id) => tx.addressNote.findUnique({ where: { id }, include: addressNoteReadInclude }),
  applyUpdate: updateAddressNote,
  hasTaps: false,
  hasBranches: false,
});
