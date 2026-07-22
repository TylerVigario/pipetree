/**
 * Typed per-entry HTTP surface for this entry type.
 *
 * Spec: docs/entry/entry-api-surface.md (20 types × 3 verbs). Orchestration
 * lives in `makeEntryCollectionRoute`; this supplies the per-type descriptor.
 */

import { makeEntryCollectionRoute } from "@/lib/api/entry-routes";
import { EntryType } from "@/lib/enum-metadata";
import {
  createBranchInspection,
  branchInspectionCreateSchema,
  branchInspectionReadInclude,
} from "@/lib/submissions/entries/branch-inspection";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.branch_inspection,
  allowServiceToken: true,
  typeName: "branch_inspection",
  schema: branchInspectionCreateSchema,
  extractInput: (data) => data.branchInspection,
  create: createBranchInspection,
  read: (tx, id) =>
    tx.branchInspection.findUnique({ where: { id }, include: branchInspectionReadInclude }),
});
