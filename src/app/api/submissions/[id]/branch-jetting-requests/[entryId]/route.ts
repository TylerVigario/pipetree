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
  updateBranchJettingRequest,
  branchJettingRequestPatchSchema,
  branchJettingRequestReadInclude,
  branchJettingRequestSnapshot,
  type BranchJettingRequestInput,
} from "@/lib/submissions/entries/branch-jetting-request";

export const { PATCH, DELETE } = makeEntryDetailRoutes<BranchJettingRequestInput>({
  entryType: EntryType.branch_jetting_request,
  notFoundLabel: "Branch jetting request",
  childBucket: "branchJettingRequest",
  patchSchema: branchJettingRequestPatchSchema,
  snapshotCurrent: branchJettingRequestSnapshot,
  read: (tx, id) =>
    tx.branchJettingRequest.findUnique({ where: { id }, include: branchJettingRequestReadInclude }),
  applyUpdate: updateBranchJettingRequest,
  hasTaps: false,
  hasBranches: false,
});
