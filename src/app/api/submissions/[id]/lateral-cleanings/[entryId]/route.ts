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
  updateLateralCleaning,
  lateralCleaningPatchSchema,
  lateralCleaningReadInclude,
  lateralCleaningSnapshot,
  type LateralCleaningInput,
} from "@/lib/submissions/entries/lateral-cleaning";

export const { PATCH, DELETE } = makeEntryDetailRoutes<LateralCleaningInput>({
  entryType: EntryType.lateral_cleaning,
  notFoundLabel: "Lateral cleaning",
  childBucket: "lateralCleaning",
  patchSchema: lateralCleaningPatchSchema,
  snapshotCurrent: lateralCleaningSnapshot,
  read: (tx, id) =>
    tx.lateralCleaning.findUnique({ where: { id }, include: lateralCleaningReadInclude }),
  applyUpdate: updateLateralCleaning,
  hasTaps: false,
  hasBranches: false,
});
