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
  createBranchJetting,
  branchJettingCreateSchema,
  branchJettingReadInclude,
} from "@/lib/submissions/entries/branch-jetting";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.branch_jetting,
  typeName: "branch_jetting",
  schema: branchJettingCreateSchema,
  extractInput: (data) => data.branchJetting,
  create: createBranchJetting,
  read: (tx, id) =>
    tx.branchJetting.findUnique({ where: { id }, include: branchJettingReadInclude }),
});
