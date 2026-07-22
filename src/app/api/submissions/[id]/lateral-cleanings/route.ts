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
  createLateralCleaning,
  lateralCleaningCreateSchema,
  lateralCleaningReadInclude,
} from "@/lib/submissions/entries/lateral-cleaning";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.lateral_cleaning,
  typeName: "lateral_cleaning",
  schema: lateralCleaningCreateSchema,
  extractInput: (data) => data.lateralCleaning,
  create: createLateralCleaning,
  read: (tx, id) =>
    tx.lateralCleaning.findUnique({ where: { id }, include: lateralCleaningReadInclude }),
});
