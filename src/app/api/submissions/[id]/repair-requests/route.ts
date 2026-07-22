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
  createRepairRequest,
  repairRequestCreateSchema,
  repairRequestReadInclude,
} from "@/lib/submissions/entries/repair-request";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.repair_request,
  typeName: "repair_request",
  schema: repairRequestCreateSchema,
  extractInput: (data) => data.repairRequest,
  create: createRepairRequest,
  read: (tx, id) =>
    tx.repairRequest.findUnique({ where: { id }, include: repairRequestReadInclude }),
});
