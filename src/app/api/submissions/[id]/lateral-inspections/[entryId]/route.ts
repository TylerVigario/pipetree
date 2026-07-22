/**
 * Typed per-entry HTTP surface for this entry type — detail (PATCH/DELETE).
 * Hard-delete cascades to the typed child + branch taps + attachments; the
 * pre-delete audit snapshot is the surviving record. Orchestration lives in
 * `makeEntryDetailRoutes`; this supplies the per-type descriptor.
 *
 * Spec: docs/entry/entry-api-surface.md § "DELETE handler pattern (per type)".
 */

import { makeEntryDetailRoutes } from "@/lib/api/entry-routes";
import { EntryType } from "@/lib/enum-metadata";
import {
  updateLateralInspection,
  lateralInspectionPatchSchema,
  lateralInspectionReadInclude,
  lateralInspectionSnapshot,
  type BranchTapInput,
  type LateralInspectionInput,
} from "@/lib/submissions/entries/lateral-inspection";

export const { PATCH, DELETE } = makeEntryDetailRoutes<
  Omit<LateralInspectionInput, "branches">,
  never,
  BranchTapInput
>({
  entryType: EntryType.lateral_inspection,
  allowServiceToken: true,
  notFoundLabel: "Lateral inspection",
  childBucket: "lateralInspection",
  patchSchema: lateralInspectionPatchSchema,
  snapshotCurrent: lateralInspectionSnapshot,
  read: (tx, id) =>
    tx.lateralInspection.findUnique({ where: { id }, include: lateralInspectionReadInclude }),
  applyUpdate: updateLateralInspection,
  hasTaps: false,
  hasBranches: true,
});
