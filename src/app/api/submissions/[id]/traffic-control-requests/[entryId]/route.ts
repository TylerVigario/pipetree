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
  updateTrafficControlRequest,
  trafficControlRequestPatchSchema,
  trafficControlRequestReadInclude,
  trafficControlRequestSnapshot,
  type TrafficControlRequestInput,
} from "@/lib/submissions/entries/traffic-control-request";

export const { PATCH, DELETE } = makeEntryDetailRoutes<TrafficControlRequestInput>({
  entryType: EntryType.traffic_control_request,
  notFoundLabel: "Traffic control request",
  childBucket: "trafficControlRequest",
  patchSchema: trafficControlRequestPatchSchema,
  snapshotCurrent: trafficControlRequestSnapshot,
  read: (tx, id) =>
    tx.trafficControlRequest.findUnique({
      where: { id },
      include: trafficControlRequestReadInclude,
    }),
  applyUpdate: updateTrafficControlRequest,
  hasTaps: false,
  hasBranches: false,
});
