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
  createLateralJettingRequest,
  lateralJettingRequestCreateSchema,
  lateralJettingRequestReadInclude,
} from "@/lib/submissions/entries/lateral-jetting-request";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.lateral_jetting_request,
  typeName: "lateral_jetting_request",
  schema: lateralJettingRequestCreateSchema,
  extractInput: (data) => data.lateralJettingRequest,
  create: createLateralJettingRequest,
  read: (tx, id) =>
    tx.lateralJettingRequest.findUnique({
      where: { id },
      include: lateralJettingRequestReadInclude,
    }),
});
