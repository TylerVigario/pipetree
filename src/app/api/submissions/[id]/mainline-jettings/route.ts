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
  createMainlineJetting,
  mainlineJettingCreateSchema,
  mainlineJettingReadInclude,
} from "@/lib/submissions/entries/mainline-jetting";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.mainline_jetting,
  typeName: "mainline_jetting",
  schema: mainlineJettingCreateSchema,
  extractInput: (data) => data.mainlineJetting,
  create: createMainlineJetting,
  read: (tx, id) =>
    tx.mainlineJetting.findUnique({ where: { id }, include: mainlineJettingReadInclude }),
});
