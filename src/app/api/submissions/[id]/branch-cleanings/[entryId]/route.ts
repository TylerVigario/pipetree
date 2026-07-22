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
  updateBranchCleaning,
  branchCleaningPatchSchema,
  branchCleaningReadInclude,
  branchCleaningSnapshot,
  type BranchCleaningInput,
} from "@/lib/submissions/entries/branch-cleaning";

export const { PATCH, DELETE } = makeEntryDetailRoutes<BranchCleaningInput>({
  entryType: EntryType.branch_cleaning,
  notFoundLabel: "Branch cleaning",
  childBucket: "branchCleaning",
  patchSchema: branchCleaningPatchSchema,
  snapshotCurrent: branchCleaningSnapshot,
  read: (tx, id) =>
    tx.branchCleaning.findUnique({ where: { id }, include: branchCleaningReadInclude }),
  applyUpdate: updateBranchCleaning,
  hasTaps: false,
  hasBranches: false,
});
