/**
 * Typed per-entry HTTP surface for this entry type.
 *
 * Spec: docs/entry/entry-api-surface.md (20 types × 3 verbs). Orchestration
 * lives in `makeEntryCollectionRoute`; this supplies the per-type descriptor.
 * Session-only — action entries don't accept service tokens (only the three
 * inspection endpoints do; see § "Service tokens").
 */

import { makeEntryCollectionRoute } from "@/lib/api/entry-routes";
import { EntryType } from "@/lib/enum-metadata";
import {
  createTrafficControlRequest,
  trafficControlRequestCreateSchema,
  trafficControlRequestReadInclude,
} from "@/lib/submissions/entries/traffic-control-request";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.traffic_control_request,
  typeName: "traffic_control_request",
  schema: trafficControlRequestCreateSchema,
  extractInput: (data) => data.trafficControlRequest,
  create: createTrafficControlRequest,
  read: (tx, id) =>
    tx.trafficControlRequest.findUnique({
      where: { id },
      include: trafficControlRequestReadInclude,
    }),
});
