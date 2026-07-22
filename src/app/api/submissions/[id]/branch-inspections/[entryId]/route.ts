/**
 * Typed per-entry HTTP surface for this entry type — detail (PATCH/DELETE).
 * Hard-delete cascades to the typed child + branch taps + attachments; the
 * pre-delete audit snapshot is the surviving record. Orchestration lives in
 * `makeEntryDetailRoutes`; this supplies the per-type descriptor.
 *
 * Spec: docs/entry/entry-api-surface.md § "DELETE handler pattern (per type)".
 */

import { makeEntryDetailRoutes } from "@/lib/api/entry-routes";
import { EntryType } from "@/lib/enum-metadata";
import {
  updateBranchInspection,
  branchInspectionPatchSchema,
  branchInspectionReadInclude,
  branchInspectionSnapshot,
  type BranchInspectionInput,
} from "@/lib/submissions/entries/branch-inspection";
import type { BranchTapInput } from "@/lib/submissions/entries/lateral-inspection";

export const { PATCH, DELETE } = makeEntryDetailRoutes<
  Omit<BranchInspectionInput, "branches">,
  never,
  BranchTapInput
>({
  entryType: EntryType.branch_inspection,
  allowServiceToken: true,
  notFoundLabel: "Branch inspection",
  childBucket: "branchInspection",
  patchSchema: branchInspectionPatchSchema,
  snapshotCurrent: branchInspectionSnapshot,
  read: (tx, id) =>
    tx.branchInspection.findUnique({ where: { id }, include: branchInspectionReadInclude }),
  applyUpdate: updateBranchInspection,
  hasTaps: false,
  hasBranches: true,
});
