/**
 * Response contracts for the typed-entry read shapes. Every
 * `<Type>Read` (the `Prisma.<Type>GetPayload<{ include: <Type>ReadInclude }>`
 * a route echoes today) gets a zod mirror here. The entry factory looks the
 * right one up by `entryType` via `READ_SCHEMA_BY_ENTRY_TYPE` and runs it
 * through `respond()` before sending, so the 40 collection/detail routes —
 * and, later, the detail-GET `entries[]` union — share one source of truth
 * for the wire shape instead of echoing raw Prisma rows.
 *
 * Each schema is proven against its Prisma payload type at compile time (see
 * the `AssertEqual` block at the bottom). That check is load-bearing: a
 * *missing* column would not surface at runtime — zod strips unknown keys, so
 * an incomplete schema would still 200 while silently dropping the field from
 * the wire. The type check catches missing / extra / mistyped columns; the
 * existing per-type route tests catch a schema that rejects real data.
 *
 * Temporal fields use the `instant` helper (`Date` in, ISO `…Z` out).
 * Every entry timestamp is an instant — no calendar-day fields here.
 */

import { z } from "zod";
import { instant } from "@/lib/schemas/temporal";
import {
  AccessOutcome,
  AccessPointType,
  AttachmentCategory,
  BranchTapObligationLevel,
  CaptureSource,
  CleaningMethod,
  Direction,
  EntryType,
  FileType,
  NozzleHead,
  PipeSystem,
  QcStatus,
  ResultCode,
  SurfaceType,
  TapObligationLevel,
} from "@/lib/enum-metadata";

import type { MainlineInspectionRead } from "./mainline-inspection";
import type { LateralInspectionRead } from "./lateral-inspection";
import type { BranchInspectionRead } from "./branch-inspection";
import type { CustomerAccessRead } from "./customer-access";
import type { MainlineJettingRequestRead } from "./mainline-jetting-request";
import type { LateralJettingRequestRead } from "./lateral-jetting-request";
import type { BranchJettingRequestRead } from "./branch-jetting-request";
import type { MainlineJettingRead } from "./mainline-jetting";
import type { LateralJettingRead } from "./lateral-jetting";
import type { BranchJettingRead } from "./branch-jetting";
import type { LateralCleaningRead } from "./lateral-cleaning";
import type { BranchCleaningRead } from "./branch-cleaning";
import type { LateralCleanoutRequestRead } from "./lateral-cleanout-request";
import type { BranchCleanoutRequestRead } from "./branch-cleanout-request";
import type { LateralCleanoutInstallRead } from "./lateral-cleanout-install";
import type { BranchCleanoutInstallRead } from "./branch-cleanout-install";
import type { TrafficControlRequestRead } from "./traffic-control-request";
import type { RepairRequestRead } from "./repair-request";
import type { NoteRead } from "./note";
import type { AddressNoteRead } from "./address-note";
import type { LoadedEntry } from "./load";

// ── Shared leaf shapes ───────────────────────────────────────────────

const imageMetadataReadSchema = z.object({
  attachmentId: z.number().int(),
  capturedAt: instant,
  captureSource: z.nativeEnum(CaptureSource),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  gpsAccuracy: z.number().nullable(),
  heading: z.number().nullable(),
  headingAccuracy: z.number().nullable(),
  pitch: z.number().nullable(),
  orientation: z.string().nullable(),
});

const pdfMetadataReadSchema = z.object({
  attachmentId: z.number().int(),
  pageCount: z.number().int(),
  title: z.string().nullable(),
  author: z.string().nullable(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
});

export const attachmentReadSchema = z.object({
  id: z.number().int(),
  submissionId: z.number().int(),
  entryId: z.number().int().nullable(),
  draftId: z.number().int().nullable(),
  category: z.nativeEnum(AttachmentCategory),
  filePath: z.string(),
  fileName: z.string(),
  fileSize: z.number().int(),
  fileType: z.nativeEnum(FileType),
  caption: z.string().nullable(),
  // The upload session that produced this attachment (resumable path; null for
  // legacy/direct uploads). Surfaced because the read shape mirrors the Prisma
  // payload exactly. Safe to expose: it's a server-generated opaque id (minted
  // at /api/attachments/init) for an already-finalized upload, returned only on
  // attachments the caller can already access — and /complete's idempotent
  // lookup by uploadId is itself access-checked.
  uploadId: z.string().nullable(),
  createdAt: instant,
  imageMetadata: imageMetadataReadSchema.nullable(),
  pdfMetadata: pdfMetadataReadSchema.nullable(),
});

/** GET `/api/attachments` — the array of attachment rows (same shape the
 *  entry/draft/submission reads nest). Reused by the attachments cluster. */
export const attachmentListResponseSchema = z.array(attachmentReadSchema);

const propertyReadSchema = z.object({
  id: z.number().int(),
  projectId: z.number().int(),
  houseNumber: z.string(),
  streetName: z.string(),
  placeId: z.string().nullable(),
  latitude: z.number(),
  longitude: z.number(),
  createdAt: instant,
  updatedAt: instant,
});

const mainlineTapReadSchema = z.object({
  id: z.number().int(),
  entryId: z.number().int(),
  submissionId: z.number().int(),
  projectId: z.number().int(),
  propertyId: z.number().int(),
  building: z.string().nullable(),
  lateralId: z.string(),
  location: z.number(),
  obligationLevel: z.nativeEnum(TapObligationLevel),
  createdAt: instant,
  property: propertyReadSchema,
});

const branchTapReadSchema = z.object({
  id: z.number().int(),
  entryId: z.number().int(),
  submissionId: z.number().int(),
  projectId: z.number().int(),
  propertyId: z.number().int(),
  building: z.string().nullable(),
  lateralId: z.string(),
  branchId: z.string(),
  location: z.number(),
  branchObligationLevel: z.nativeEnum(BranchTapObligationLevel),
  createdAt: instant,
  property: propertyReadSchema,
});

// ── Base SubmissionEntry shape, per the `<Type>ReadInclude` `entry` relation ──

const baseEntryFields = {
  id: z.number().int(),
  submissionId: z.number().int(),
  projectId: z.number().int(),
  entryType: z.nativeEnum(EntryType),
  sortOrder: z.number().int(),
  notes: z.string().nullable(),
  createdAt: instant,
  updatedAt: instant,
  attachments: z.array(attachmentReadSchema),
};

/** Action entries: base + attachments only. */
const baseEntryReadSchema = z.object(baseEntryFields);
/** Mainline inspections additionally carry `mainlineTaps[]`. */
const mainlineEntryReadSchema = z.object({
  ...baseEntryFields,
  mainlineTaps: z.array(mainlineTapReadSchema),
});
/** Lateral / branch inspections additionally carry `branchTaps[]`. */
const branchTapEntryReadSchema = z.object({
  ...baseEntryFields,
  branchTaps: z.array(branchTapReadSchema),
});

// ── Inspection segment columns (shared by mainline / lateral / branch) ──

const segmentColumns = {
  pipeSystem: z.nativeEnum(PipeSystem),
  fromType: z.nativeEnum(AccessPointType),
  fromId: z.string(),
  toType: z.nativeEnum(AccessPointType),
  toId: z.string(),
  direction: z.nativeEnum(Direction),
  isContinuation: z.boolean(),
  distance: z.number(),
  resultCode: z.nativeEnum(ResultCode),
  depthFrom: z.number().int().nullable(),
  depthTo: z.number().int().nullable(),
  visualOnly: z.boolean(),
};

const inspectionPmColumns = {
  qcStatus: z.nativeEnum(QcStatus).nullable(),
  qcNotes: z.string().nullable(),
  videoReceivedBy: z.number().int().nullable(),
  videoReceivedAt: instant.nullable(),
  mapUpdatedBy: z.number().int().nullable(),
  mapUpdatedAt: instant.nullable(),
};

// ── Inspections ──────────────────────────────────────────────────────

export const mainlineInspectionReadSchema = z.object({
  id: z.number().int(),
  ...segmentColumns,
  ...inspectionPmColumns,
  entry: mainlineEntryReadSchema,
});

export const lateralInspectionReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  building: z.string().nullable(),
  lateralId: z.string(),
  ...segmentColumns,
  // Lateral/branch only — permission to reach the property access point.
  // Not in segmentColumns (mainline has no property access). See schema.
  permissionRequired: z.boolean(),
  ...inspectionPmColumns,
  property: propertyReadSchema,
  entry: branchTapEntryReadSchema,
});

export const branchInspectionReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  building: z.string().nullable(),
  lateralId: z.string(),
  branchId: z.string(),
  ...segmentColumns,
  permissionRequired: z.boolean(),
  ...inspectionPmColumns,
  property: propertyReadSchema,
  entry: branchTapEntryReadSchema,
});

// ── Action entries ───────────────────────────────────────────────────

export const customerAccessReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  attemptedAt: instant,
  outcome: z.nativeEnum(AccessOutcome),
  scheduledReturn: instant.nullable(),
  contactName: z.string().nullable(),
  contactPhone: z.string().nullable(),
  property: propertyReadSchema,
  entry: baseEntryReadSchema,
});

export const mainlineJettingRequestReadSchema = z.object({
  id: z.number().int(),
  pipeSystem: z.nativeEnum(PipeSystem),
  fromType: z.nativeEnum(AccessPointType),
  fromId: z.string(),
  toType: z.nativeEnum(AccessPointType),
  toId: z.string(),
  reason: z.string(),
  dewatering: z.boolean(),
  plugRequired: z.boolean(),
  entry: baseEntryReadSchema,
});

export const lateralJettingRequestReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  lateralId: z.string(),
  pipeSystem: z.nativeEnum(PipeSystem),
  fromType: z.nativeEnum(AccessPointType),
  fromId: z.string(),
  toType: z.nativeEnum(AccessPointType),
  toId: z.string(),
  reason: z.string(),
  dewatering: z.boolean(),
  plugRequired: z.boolean(),
  property: propertyReadSchema,
  entry: baseEntryReadSchema,
});

export const branchJettingRequestReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  lateralId: z.string(),
  branchId: z.string(),
  pipeSystem: z.nativeEnum(PipeSystem),
  fromType: z.nativeEnum(AccessPointType),
  fromId: z.string(),
  toType: z.nativeEnum(AccessPointType),
  toId: z.string(),
  reason: z.string(),
  dewatering: z.boolean(),
  plugRequired: z.boolean(),
  property: propertyReadSchema,
  entry: baseEntryReadSchema,
});

const jettingParamsReadShape = {
  pressurePsi: z.number().int().nullable(),
  flowGpm: z.number().int().nullable(),
  nozzleHead: z.nativeEnum(NozzleHead).nullable(),
};

export const mainlineJettingReadSchema = z.object({
  id: z.number().int(),
  pipeSystem: z.nativeEnum(PipeSystem),
  fromType: z.nativeEnum(AccessPointType),
  fromId: z.string(),
  toType: z.nativeEnum(AccessPointType),
  toId: z.string(),
  passes: z.number().int(),
  plugUsed: z.boolean(),
  resultCode: z.nativeEnum(ResultCode),
  ...jettingParamsReadShape,
  entry: baseEntryReadSchema,
});

export const lateralJettingReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  lateralId: z.string(),
  passes: z.number().int(),
  plugUsed: z.boolean(),
  resultCode: z.nativeEnum(ResultCode),
  ...jettingParamsReadShape,
  property: propertyReadSchema,
  entry: baseEntryReadSchema,
});

export const branchJettingReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  lateralId: z.string(),
  branchId: z.string(),
  passes: z.number().int(),
  plugUsed: z.boolean(),
  resultCode: z.nativeEnum(ResultCode),
  ...jettingParamsReadShape,
  property: propertyReadSchema,
  entry: baseEntryReadSchema,
});

export const lateralCleaningReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  lateralId: z.string(),
  cleaningMethod: z.nativeEnum(CleaningMethod),
  resultCode: z.nativeEnum(ResultCode),
  property: propertyReadSchema,
  entry: baseEntryReadSchema,
});

export const branchCleaningReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  lateralId: z.string(),
  branchId: z.string(),
  cleaningMethod: z.nativeEnum(CleaningMethod),
  resultCode: z.nativeEnum(ResultCode),
  property: propertyReadSchema,
  entry: baseEntryReadSchema,
});

export const lateralCleanoutRequestReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  lateralId: z.string(),
  lateralDepth: z.number().int(),
  surfaceType: z.nativeEnum(SurfaceType),
  reason: z.string(),
  property: propertyReadSchema,
  entry: baseEntryReadSchema,
});

export const branchCleanoutRequestReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  lateralId: z.string(),
  branchId: z.string(),
  lateralDepth: z.number().int(),
  surfaceType: z.nativeEnum(SurfaceType),
  reason: z.string(),
  property: propertyReadSchema,
  entry: baseEntryReadSchema,
});

export const lateralCleanoutInstallReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  lateralId: z.string(),
  installLocation: z.string(),
  depth: z.number().int().nullable(),
  materials: z.string(),
  property: propertyReadSchema,
  entry: baseEntryReadSchema,
});

export const branchCleanoutInstallReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  lateralId: z.string(),
  branchId: z.string(),
  installLocation: z.string(),
  depth: z.number().int().nullable(),
  materials: z.string(),
  property: propertyReadSchema,
  entry: baseEntryReadSchema,
});

export const trafficControlRequestReadSchema = z.object({
  id: z.number().int(),
  pipeSystem: z.nativeEnum(PipeSystem),
  accessType: z.nativeEnum(AccessPointType),
  accessId: z.string(),
  reason: z.string(),
  entry: baseEntryReadSchema,
});

export const repairRequestReadSchema = z.object({
  id: z.number().int(),
  equipmentAffected: z.string(),
  description: z.string(),
  entry: baseEntryReadSchema,
});

export const noteReadSchema = z.object({
  id: z.number().int(),
  text: z.string(),
  entry: baseEntryReadSchema,
});

export const addressNoteReadSchema = z.object({
  id: z.number().int(),
  propertyId: z.number().int(),
  text: z.string(),
  property: propertyReadSchema,
  entry: baseEntryReadSchema,
});

// ── Registry: entryType → its read contract ──────────────────────────
//
// The factory (`makeEntryCollectionRoute` / `makeEntryDetailRoutes`) looks
// the schema up here by `config.entryType` and runs the row through
// `respond()`. `Record<EntryType, …>` is exhaustive — adding an entry type
// without a contract is a compile error.

export const READ_SCHEMA_BY_ENTRY_TYPE: Record<EntryType, z.ZodType> = {
  [EntryType.mainline_inspection]: mainlineInspectionReadSchema,
  [EntryType.lateral_inspection]: lateralInspectionReadSchema,
  [EntryType.branch_inspection]: branchInspectionReadSchema,
  [EntryType.customer_access]: customerAccessReadSchema,
  [EntryType.mainline_jetting_request]: mainlineJettingRequestReadSchema,
  [EntryType.lateral_jetting_request]: lateralJettingRequestReadSchema,
  [EntryType.branch_jetting_request]: branchJettingRequestReadSchema,
  [EntryType.mainline_jetting]: mainlineJettingReadSchema,
  [EntryType.lateral_jetting]: lateralJettingReadSchema,
  [EntryType.branch_jetting]: branchJettingReadSchema,
  [EntryType.lateral_cleaning]: lateralCleaningReadSchema,
  [EntryType.branch_cleaning]: branchCleaningReadSchema,
  [EntryType.lateral_cleanout_request]: lateralCleanoutRequestReadSchema,
  [EntryType.branch_cleanout_request]: branchCleanoutRequestReadSchema,
  [EntryType.lateral_cleanout_install]: lateralCleanoutInstallReadSchema,
  [EntryType.branch_cleanout_install]: branchCleanoutInstallReadSchema,
  [EntryType.traffic_control_request]: trafficControlRequestReadSchema,
  [EntryType.repair_request]: repairRequestReadSchema,
  [EntryType.note]: noteReadSchema,
  [EntryType.address_note]: addressNoteReadSchema,
};

// ── The merged-entries union ─────────────────────────────────────────
//
// `loadSubmissionEntries` tags each row with a camelCase `kind` discriminator
// (the detail GET's `entries[]`). This mirrors that `LoadedEntry` union: each
// per-type read schema, plus its `kind` literal. Consumed by the submission
// detail response contract (`submissionDetailResponseSchema`).

export const loadedEntrySchema = z.discriminatedUnion("kind", [
  mainlineInspectionReadSchema.extend({ kind: z.literal("mainlineInspection") }),
  lateralInspectionReadSchema.extend({ kind: z.literal("lateralInspection") }),
  branchInspectionReadSchema.extend({ kind: z.literal("branchInspection") }),
  customerAccessReadSchema.extend({ kind: z.literal("customerAccess") }),
  mainlineJettingRequestReadSchema.extend({ kind: z.literal("mainlineJettingRequest") }),
  lateralJettingRequestReadSchema.extend({ kind: z.literal("lateralJettingRequest") }),
  branchJettingRequestReadSchema.extend({ kind: z.literal("branchJettingRequest") }),
  mainlineJettingReadSchema.extend({ kind: z.literal("mainlineJetting") }),
  lateralJettingReadSchema.extend({ kind: z.literal("lateralJetting") }),
  branchJettingReadSchema.extend({ kind: z.literal("branchJetting") }),
  lateralCleaningReadSchema.extend({ kind: z.literal("lateralCleaning") }),
  branchCleaningReadSchema.extend({ kind: z.literal("branchCleaning") }),
  lateralCleanoutRequestReadSchema.extend({ kind: z.literal("lateralCleanoutRequest") }),
  branchCleanoutRequestReadSchema.extend({ kind: z.literal("branchCleanoutRequest") }),
  lateralCleanoutInstallReadSchema.extend({ kind: z.literal("lateralCleanoutInstall") }),
  branchCleanoutInstallReadSchema.extend({ kind: z.literal("branchCleanoutInstall") }),
  trafficControlRequestReadSchema.extend({ kind: z.literal("trafficControlRequest") }),
  repairRequestReadSchema.extend({ kind: z.literal("repairRequest") }),
  noteReadSchema.extend({ kind: z.literal("note") }),
  addressNoteReadSchema.extend({ kind: z.literal("addressNote") }),
]);

// ── Compile-time proof: each schema's INPUT type matches its Prisma payload ──
//
// We compare `z.input<schema>` (the data passed INTO `respond()` — the Prisma
// row), not `z.infer`/`z.output`. The two are identical today, but once the
// formatting flip adds output transforms (e.g. `Date` → `YYYY-MM-DD`) the
// output diverges from the payload while the INPUT still must equal it — so
// `z.input` keeps proving the real invariant (the row the route hands in is
// shaped exactly as declared) without breaking on intentional transforms.
//
// `AssertEqual` is mutual assignability, not nominal identity: every column
// present with a compatible type in both directions. Tolerant of differences
// that don't affect assignability either way (e.g. `readonly`; Float/Int both
// infer `number`) but a missing, extra, or mistyped column fails the build at
// the offending position — the check a runtime test can't do, since zod
// strips an unknown key rather than erroring. No runtime cost; never read.
type AssertEqual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const _typeChecks: [
  AssertEqual<z.input<typeof mainlineInspectionReadSchema>, MainlineInspectionRead>,
  AssertEqual<z.input<typeof lateralInspectionReadSchema>, LateralInspectionRead>,
  AssertEqual<z.input<typeof branchInspectionReadSchema>, BranchInspectionRead>,
  AssertEqual<z.input<typeof customerAccessReadSchema>, CustomerAccessRead>,
  AssertEqual<z.input<typeof mainlineJettingRequestReadSchema>, MainlineJettingRequestRead>,
  AssertEqual<z.input<typeof lateralJettingRequestReadSchema>, LateralJettingRequestRead>,
  AssertEqual<z.input<typeof branchJettingRequestReadSchema>, BranchJettingRequestRead>,
  AssertEqual<z.input<typeof mainlineJettingReadSchema>, MainlineJettingRead>,
  AssertEqual<z.input<typeof lateralJettingReadSchema>, LateralJettingRead>,
  AssertEqual<z.input<typeof branchJettingReadSchema>, BranchJettingRead>,
  AssertEqual<z.input<typeof lateralCleaningReadSchema>, LateralCleaningRead>,
  AssertEqual<z.input<typeof branchCleaningReadSchema>, BranchCleaningRead>,
  AssertEqual<z.input<typeof lateralCleanoutRequestReadSchema>, LateralCleanoutRequestRead>,
  AssertEqual<z.input<typeof branchCleanoutRequestReadSchema>, BranchCleanoutRequestRead>,
  AssertEqual<z.input<typeof lateralCleanoutInstallReadSchema>, LateralCleanoutInstallRead>,
  AssertEqual<z.input<typeof branchCleanoutInstallReadSchema>, BranchCleanoutInstallRead>,
  AssertEqual<z.input<typeof trafficControlRequestReadSchema>, TrafficControlRequestRead>,
  AssertEqual<z.input<typeof repairRequestReadSchema>, RepairRequestRead>,
  AssertEqual<z.input<typeof noteReadSchema>, NoteRead>,
  AssertEqual<z.input<typeof addressNoteReadSchema>, AddressNoteRead>,
  AssertEqual<z.input<typeof loadedEntrySchema>, LoadedEntry>,
] = [
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
  true,
];
void _typeChecks;
