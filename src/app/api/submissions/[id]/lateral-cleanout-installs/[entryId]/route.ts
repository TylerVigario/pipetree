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
  updateLateralCleanoutInstall,
  lateralCleanoutInstallPatchSchema,
  lateralCleanoutInstallReadInclude,
  lateralCleanoutInstallSnapshot,
  type LateralCleanoutInstallInput,
} from "@/lib/submissions/entries/lateral-cleanout-install";

export const { PATCH, DELETE } = makeEntryDetailRoutes<LateralCleanoutInstallInput>({
  entryType: EntryType.lateral_cleanout_install,
  notFoundLabel: "Lateral cleanout install",
  childBucket: "lateralCleanoutInstall",
  patchSchema: lateralCleanoutInstallPatchSchema,
  snapshotCurrent: lateralCleanoutInstallSnapshot,
  read: (tx, id) =>
    tx.lateralCleanoutInstall.findUnique({
      where: { id },
      include: lateralCleanoutInstallReadInclude,
    }),
  applyUpdate: updateLateralCleanoutInstall,
  hasTaps: false,
  hasBranches: false,
});
