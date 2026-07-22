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
  createBranchJettingRequest,
  branchJettingRequestCreateSchema,
  branchJettingRequestReadInclude,
} from "@/lib/submissions/entries/branch-jetting-request";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.branch_jetting_request,
  typeName: "branch_jetting_request",
  schema: branchJettingRequestCreateSchema,
  extractInput: (data) => data.branchJettingRequest,
  create: createBranchJettingRequest,
  read: (tx, id) =>
    tx.branchJettingRequest.findUnique({ where: { id }, include: branchJettingRequestReadInclude }),
});
