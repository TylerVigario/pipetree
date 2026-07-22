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
  updateMainlineJettingRequest,
  mainlineJettingRequestPatchSchema,
  mainlineJettingRequestReadInclude,
  mainlineJettingRequestSnapshot,
  type MainlineJettingRequestInput,
} from "@/lib/submissions/entries/mainline-jetting-request";

export const { PATCH, DELETE } = makeEntryDetailRoutes<MainlineJettingRequestInput>({
  entryType: EntryType.mainline_jetting_request,
  notFoundLabel: "Mainline jetting request",
  childBucket: "mainlineJettingRequest",
  patchSchema: mainlineJettingRequestPatchSchema,
  snapshotCurrent: mainlineJettingRequestSnapshot,
  read: (tx, id) =>
    tx.mainlineJettingRequest.findUnique({
      where: { id },
      include: mainlineJettingRequestReadInclude,
    }),
  applyUpdate: updateMainlineJettingRequest,
  hasTaps: false,
  hasBranches: false,
});
