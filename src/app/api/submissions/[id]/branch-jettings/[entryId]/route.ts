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
  updateBranchJetting,
  branchJettingPatchSchema,
  branchJettingReadInclude,
  branchJettingSnapshot,
  type BranchJettingInput,
} from "@/lib/submissions/entries/branch-jetting";

export const { PATCH, DELETE } = makeEntryDetailRoutes<BranchJettingInput>({
  entryType: EntryType.branch_jetting,
  notFoundLabel: "Branch jetting",
  childBucket: "branchJetting",
  patchSchema: branchJettingPatchSchema,
  snapshotCurrent: branchJettingSnapshot,
  read: (tx, id) =>
    tx.branchJetting.findUnique({ where: { id }, include: branchJettingReadInclude }),
  applyUpdate: updateBranchJetting,
  hasTaps: false,
  hasBranches: false,
});
