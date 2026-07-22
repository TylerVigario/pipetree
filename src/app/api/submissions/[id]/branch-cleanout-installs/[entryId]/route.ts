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
  updateBranchCleanoutInstall,
  branchCleanoutInstallPatchSchema,
  branchCleanoutInstallReadInclude,
  branchCleanoutInstallSnapshot,
  type BranchCleanoutInstallInput,
} from "@/lib/submissions/entries/branch-cleanout-install";

export const { PATCH, DELETE } = makeEntryDetailRoutes<BranchCleanoutInstallInput>({
  entryType: EntryType.branch_cleanout_install,
  notFoundLabel: "Branch cleanout install",
  childBucket: "branchCleanoutInstall",
  patchSchema: branchCleanoutInstallPatchSchema,
  snapshotCurrent: branchCleanoutInstallSnapshot,
  read: (tx, id) =>
    tx.branchCleanoutInstall.findUnique({
      where: { id },
      include: branchCleanoutInstallReadInclude,
    }),
  applyUpdate: updateBranchCleanoutInstall,
  hasTaps: false,
  hasBranches: false,
});
