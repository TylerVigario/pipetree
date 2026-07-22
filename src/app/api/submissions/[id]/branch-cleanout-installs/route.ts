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
  createBranchCleanoutInstall,
  branchCleanoutInstallCreateSchema,
  branchCleanoutInstallReadInclude,
} from "@/lib/submissions/entries/branch-cleanout-install";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.branch_cleanout_install,
  typeName: "branch_cleanout_install",
  schema: branchCleanoutInstallCreateSchema,
  extractInput: (data) => data.branchCleanoutInstall,
  create: createBranchCleanoutInstall,
  read: (tx, id) =>
    tx.branchCleanoutInstall.findUnique({
      where: { id },
      include: branchCleanoutInstallReadInclude,
    }),
});
