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
  updateCustomerAccess,
  customerAccessPatchSchema,
  customerAccessReadInclude,
  customerAccessSnapshot,
  type CustomerAccessInput,
} from "@/lib/submissions/entries/customer-access";

export const { PATCH, DELETE } = makeEntryDetailRoutes<CustomerAccessInput>({
  entryType: EntryType.customer_access,
  notFoundLabel: "Customer access",
  childBucket: "customerAccess",
  patchSchema: customerAccessPatchSchema,
  snapshotCurrent: customerAccessSnapshot,
  read: (tx, id) =>
    tx.customerAccess.findUnique({ where: { id }, include: customerAccessReadInclude }),
  applyUpdate: updateCustomerAccess,
  hasTaps: false,
  hasBranches: false,
});
