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
  updateRepairRequest,
  repairRequestPatchSchema,
  repairRequestReadInclude,
  repairRequestSnapshot,
  type RepairRequestInput,
} from "@/lib/submissions/entries/repair-request";

export const { PATCH, DELETE } = makeEntryDetailRoutes<RepairRequestInput>({
  entryType: EntryType.repair_request,
  notFoundLabel: "Repair request",
  childBucket: "repairRequest",
  patchSchema: repairRequestPatchSchema,
  snapshotCurrent: repairRequestSnapshot,
  read: (tx, id) =>
    tx.repairRequest.findUnique({ where: { id }, include: repairRequestReadInclude }),
  applyUpdate: updateRepairRequest,
  hasTaps: false,
  hasBranches: false,
});
