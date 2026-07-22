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
  createBranchCleaning,
  branchCleaningCreateSchema,
  branchCleaningReadInclude,
} from "@/lib/submissions/entries/branch-cleaning";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.branch_cleaning,
  typeName: "branch_cleaning",
  schema: branchCleaningCreateSchema,
  extractInput: (data) => data.branchCleaning,
  create: createBranchCleaning,
  read: (tx, id) =>
    tx.branchCleaning.findUnique({ where: { id }, include: branchCleaningReadInclude }),
});
