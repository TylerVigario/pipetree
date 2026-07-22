/**
 * Typed per-entry HTTP surface for this entry type.
 *
 * Spec: docs/entry/entry-api-surface.md (20 types × 3 verbs). Orchestration
 * lives in `makeEntryCollectionRoute`; this supplies the per-type descriptor.
 */

import { makeEntryCollectionRoute } from "@/lib/api/entry-routes";
import { EntryType } from "@/lib/enum-metadata";
import {
  createLateralInspection,
  lateralInspectionCreateSchema,
  lateralInspectionReadInclude,
} from "@/lib/submissions/entries/lateral-inspection";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.lateral_inspection,
  allowServiceToken: true,
  typeName: "lateral_inspection",
  schema: lateralInspectionCreateSchema,
  extractInput: (data) => data.lateralInspection,
  create: createLateralInspection,
  read: (tx, id) =>
    tx.lateralInspection.findUnique({ where: { id }, include: lateralInspectionReadInclude }),
});
