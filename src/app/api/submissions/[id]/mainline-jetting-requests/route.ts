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
  createMainlineJettingRequest,
  mainlineJettingRequestCreateSchema,
  mainlineJettingRequestReadInclude,
} from "@/lib/submissions/entries/mainline-jetting-request";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.mainline_jetting_request,
  typeName: "mainline_jetting_request",
  schema: mainlineJettingRequestCreateSchema,
  extractInput: (data) => data.mainlineJettingRequest,
  create: createMainlineJettingRequest,
  read: (tx, id) =>
    tx.mainlineJettingRequest.findUnique({
      where: { id },
      include: mainlineJettingRequestReadInclude,
    }),
});
