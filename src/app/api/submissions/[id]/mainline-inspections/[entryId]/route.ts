/**
 * Typed per-entry HTTP surface for this entry type — detail
 * (PATCH/DELETE on a specific entryId). DELETE is hard-delete:
 * removes `SubmissionEntry` + cascades to typed child + taps +
 * attachments via Prisma onDelete: Cascade. The deletion event
 * recorded BEFORE the row goes is the only surviving record —
 * audit.md "Survives parent-entity deletion" makes that durable.
 *
 * Orchestration (auth, submission-access, the field-level patch/conflict
 * flow, the update/delete + audit transaction, notify) lives in
 * `makeEntryDetailRoutes`; this module supplies the per-type descriptor.
 *
 * Spec: docs/entry/entry-api-surface.md § "DELETE handler pattern (per type)".
 * Storage layer: docs/entry/entry-storage.md.
 */

import { makeEntryDetailRoutes } from "@/lib/api/entry-routes";
import { EntryType } from "@/lib/enum-metadata";
import {
  updateMainlineInspection,
  mainlineInspectionPatchSchema,
  mainlineInspectionReadInclude,
  mainlineInspectionSnapshot,
  type MainlineInspectionInput,
  type MainlineTapInput,
} from "@/lib/submissions/entries/mainline-inspection";

export const { PATCH, DELETE } = makeEntryDetailRoutes<
  Omit<MainlineInspectionInput, "taps">,
  MainlineTapInput
>({
  entryType: EntryType.mainline_inspection,
  allowServiceToken: true,
  notFoundLabel: "Mainline inspection",
  childBucket: "mainlineInspection",
  patchSchema: mainlineInspectionPatchSchema,
  snapshotCurrent: mainlineInspectionSnapshot,
  read: (tx, id) =>
    tx.mainlineInspection.findUnique({ where: { id }, include: mainlineInspectionReadInclude }),
  applyUpdate: updateMainlineInspection,
  hasTaps: true,
  hasBranches: false,
});
