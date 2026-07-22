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
  createLateralCleanoutInstall,
  lateralCleanoutInstallCreateSchema,
  lateralCleanoutInstallReadInclude,
} from "@/lib/submissions/entries/lateral-cleanout-install";

export const { POST } = makeEntryCollectionRoute({
  entryType: EntryType.lateral_cleanout_install,
  typeName: "lateral_cleanout_install",
  schema: lateralCleanoutInstallCreateSchema,
  extractInput: (data) => data.lateralCleanoutInstall,
  create: createLateralCleanoutInstall,
  read: (tx, id) =>
    tx.lateralCleanoutInstall.findUnique({
      where: { id },
      include: lateralCleanoutInstallReadInclude,
    }),
});
