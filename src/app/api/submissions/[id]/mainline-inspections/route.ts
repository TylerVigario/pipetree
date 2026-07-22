/**
 * Typed per-entry HTTP surface for this entry type.
 *
 * Spec: docs/entry/entry-api-surface.md (20 types × 3 verbs — POST list,
 * PATCH/DELETE detail; URL path is the type discriminator). Storage layer:
 * docs/entry/entry-storage.md.
 *
 * Orchestration (auth, submission-access, sortOrder, draft-finalize,
 * create + audit, notify, 201) lives in `makeEntryCollectionRoute`; this
 * module supplies only the per-type descriptor.
 */

import { makeEntryCollectionRoute } from "@/lib/api/entry-routes";
import { EntryType } from "@/lib/enum-metadata";
import {
  createMainlineInspection,
  mainlineInspectionCreateSchema,
  mainlineInspectionReadInclude,
} from "@/lib/submissions/entries/mainline-inspection";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.mainline_inspection,
  allowServiceToken: true,
  typeName: "mainline_inspection",
  schema: mainlineInspectionCreateSchema,
  extractInput: (data) => data.mainlineInspection,
  create: createMainlineInspection,
  read: (tx, id) =>
    tx.mainlineInspection.findUnique({ where: { id }, include: mainlineInspectionReadInclude }),
});
