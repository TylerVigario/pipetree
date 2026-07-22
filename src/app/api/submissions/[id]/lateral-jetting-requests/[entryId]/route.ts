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
  updateLateralJettingRequest,
  lateralJettingRequestPatchSchema,
  lateralJettingRequestReadInclude,
  lateralJettingRequestSnapshot,
  type LateralJettingRequestInput,
} from "@/lib/submissions/entries/lateral-jetting-request";

export const { PATCH, DELETE } = makeEntryDetailRoutes<LateralJettingRequestInput>({
  entryType: EntryType.lateral_jetting_request,
  notFoundLabel: "Lateral jetting request",
  childBucket: "lateralJettingRequest",
  patchSchema: lateralJettingRequestPatchSchema,
  snapshotCurrent: lateralJettingRequestSnapshot,
  read: (tx, id) =>
    tx.lateralJettingRequest.findUnique({
      where: { id },
      include: lateralJettingRequestReadInclude,
    }),
  applyUpdate: updateLateralJettingRequest,
  hasTaps: false,
  hasBranches: false,
});
