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
  createCustomerAccess,
  customerAccessCreateSchema,
  customerAccessReadInclude,
} from "@/lib/submissions/entries/customer-access";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.customer_access,
  typeName: "customer_access",
  schema: customerAccessCreateSchema,
  extractInput: (data) => data.customerAccess,
  create: createCustomerAccess,
  read: (tx, id) =>
    tx.customerAccess.findUnique({ where: { id }, include: customerAccessReadInclude }),
});
