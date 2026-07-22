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
  updateLateralCleanoutRequest,
  lateralCleanoutRequestPatchSchema,
  lateralCleanoutRequestReadInclude,
  lateralCleanoutRequestSnapshot,
  type LateralCleanoutRequestInput,
} from "@/lib/submissions/entries/lateral-cleanout-request";

export const { PATCH, DELETE } = makeEntryDetailRoutes<LateralCleanoutRequestInput>({
  entryType: EntryType.lateral_cleanout_request,
  notFoundLabel: "Lateral cleanout request",
  childBucket: "lateralCleanoutRequest",
  patchSchema: lateralCleanoutRequestPatchSchema,
  snapshotCurrent: lateralCleanoutRequestSnapshot,
  read: (tx, id) =>
    tx.lateralCleanoutRequest.findUnique({
      where: { id },
      include: lateralCleanoutRequestReadInclude,
    }),
  applyUpdate: updateLateralCleanoutRequest,
  hasTaps: false,
  hasBranches: false,
});
