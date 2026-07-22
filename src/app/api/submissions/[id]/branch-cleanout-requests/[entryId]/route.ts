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
  updateBranchCleanoutRequest,
  branchCleanoutRequestPatchSchema,
  branchCleanoutRequestReadInclude,
  branchCleanoutRequestSnapshot,
  type BranchCleanoutRequestInput,
} from "@/lib/submissions/entries/branch-cleanout-request";

export const { PATCH, DELETE } = makeEntryDetailRoutes<BranchCleanoutRequestInput>({
  entryType: EntryType.branch_cleanout_request,
  notFoundLabel: "Branch cleanout request",
  childBucket: "branchCleanoutRequest",
  patchSchema: branchCleanoutRequestPatchSchema,
  snapshotCurrent: branchCleanoutRequestSnapshot,
  read: (tx, id) =>
    tx.branchCleanoutRequest.findUnique({
      where: { id },
      include: branchCleanoutRequestReadInclude,
    }),
  applyUpdate: updateBranchCleanoutRequest,
  hasTaps: false,
  hasBranches: false,
});
