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
  updateLateralJetting,
  lateralJettingPatchSchema,
  lateralJettingReadInclude,
  lateralJettingSnapshot,
  type LateralJettingInput,
} from "@/lib/submissions/entries/lateral-jetting";

export const { PATCH, DELETE } = makeEntryDetailRoutes<LateralJettingInput>({
  entryType: EntryType.lateral_jetting,
  notFoundLabel: "Lateral jetting",
  childBucket: "lateralJetting",
  patchSchema: lateralJettingPatchSchema,
  snapshotCurrent: lateralJettingSnapshot,
  read: (tx, id) =>
    tx.lateralJetting.findUnique({ where: { id }, include: lateralJettingReadInclude }),
  applyUpdate: updateLateralJetting,
  hasTaps: false,
  hasBranches: false,
});
