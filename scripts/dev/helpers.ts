/**
 * Shared helpers for project seeds.
 *
 * Each project seed instantiates `makeSeedHelpers({ prisma, projectId })`
 * once and uses the returned methods to build submissions and entries.
 *
 * After the CTI (column-typed-inspection) refactor, every entry create
 * is a base `SubmissionEntry` row plus exactly one typed child row
 * (e.g. `LateralInspection`), plus a property find-or-create for
 * address-bearing types. The seed helpers forward typed args to the
 * per-type `createX` functions in `src/lib/submissions/entries/`,
 * then apply any seed-only concerns (qc fields, per-entry audit) in
 * the same transaction.
 */

import type { PrismaClient } from "../../generated/prisma/client.js";
import { newEventId } from "../../src/lib/audit/typeid.js";
import {
  AccessOutcome,
  AccessPointType,
  BranchTapObligationLevel,
  Direction,
  EntryType,
  EventAction,
  EventActorSource,
  EventTargetType,
  NozzleHead,
  SubmissionStatus,
  PipeSystem,
  QcStatus,
  ResultCode,
  SurfaceType,
  TapObligationLevel,
} from "../../src/lib/enum-metadata.js";
import {
  resolveProperty,
  type AddressInput,
  type PrismaTx,
} from "../../src/lib/submissions/entries/shared.js";
import { createMainlineInspection } from "../../src/lib/submissions/entries/mainline-inspection.js";
import { createLateralInspection } from "../../src/lib/submissions/entries/lateral-inspection.js";
import { createBranchInspection } from "../../src/lib/submissions/entries/branch-inspection.js";
import { createCustomerAccess } from "../../src/lib/submissions/entries/customer-access.js";
import { createMainlineJettingRequest } from "../../src/lib/submissions/entries/mainline-jetting-request.js";
import { createLateralJettingRequest } from "../../src/lib/submissions/entries/lateral-jetting-request.js";
import { createBranchJettingRequest } from "../../src/lib/submissions/entries/branch-jetting-request.js";
import { createMainlineJetting } from "../../src/lib/submissions/entries/mainline-jetting.js";
import { createLateralJetting } from "../../src/lib/submissions/entries/lateral-jetting.js";
import { createBranchJetting } from "../../src/lib/submissions/entries/branch-jetting.js";
import { createLateralCleanoutRequest } from "../../src/lib/submissions/entries/lateral-cleanout-request.js";
import { createBranchCleanoutRequest } from "../../src/lib/submissions/entries/branch-cleanout-request.js";
import { createLateralCleanoutInstall } from "../../src/lib/submissions/entries/lateral-cleanout-install.js";
import { createBranchCleanoutInstall } from "../../src/lib/submissions/entries/branch-cleanout-install.js";
import { createRepairRequest } from "../../src/lib/submissions/entries/repair-request.js";
import { createNote } from "../../src/lib/submissions/entries/note.js";
import { createTrafficControlRequest } from "../../src/lib/submissions/entries/traffic-control-request.js";

// ============================================================================
// Seed-facing address shape
// ============================================================================

/**
 * Seed-input address row. Permits null `latitude`/`longitude` (some
 * test data is pinned later); `toAddressInput` falls back to 0/0 when
 * coords are absent, matching the legacy seed's tolerance. Callers with
 * real coords should populate them.
 */
export interface ResolvedAddress {
  houseNumber: string;
  streetName: string;
  building: string | null;
  formatted?: string;
  placeId: string | null;
  latitude: number | null;
  longitude: number | null;
}

function toAddressInput(a: ResolvedAddress): AddressInput {
  return {
    houseNumber: a.houseNumber,
    streetName: a.streetName,
    placeId: a.placeId,
    latitude: a.latitude ?? 0,
    longitude: a.longitude ?? 0,
  };
}

// ============================================================================
// Seed input shapes — one per helper
// ============================================================================

export interface MainlineInput {
  fromMH: string;
  toMH: string;
  distance: number;
}

export interface MainlineTapSeedInput {
  address: ResolvedAddress;
  location: number;
  building?: string | null;
  lateralId?: string;
  obligationLevel?: TapObligationLevel;
  latitudeOverride?: number;
  longitudeOverride?: number;
}

export interface BranchTapSeedInput {
  branchId: string;
  location: number;
  destinationBuilding?: string | null;
  destinationAddress?: ResolvedAddress;
  /** Defaults to BranchTapObligationLevel.requested. Set to
   *  BranchTapObligationLevel.not_requested for sealed/yard-drain branches
   *  the operator wants excluded from the full-trace check. */
  branchObligationLevel?: BranchTapObligationLevel;
}

export interface CreateSubmissionArgs {
  date: Date;
  userId: number;
  truckId: number;
  status: "draft" | "submitted" | "locked";
  notes?: string;
}

export interface AddMainlineArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  mainline: MainlineInput;
  pipeSystem?: PipeSystem;
  resultCode?: ResultCode;
  qcStatus?: QcStatus;
  qcNotes?: string;
  isContinuation?: boolean;
  notes?: string;
  taps: MainlineTapSeedInput[];
  createdAt: Date;
}

export interface AddLateralArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  address: ResolvedAddress;
  building?: string | null;
  lateralId?: string;
  pipeSystem?: PipeSystem;
  fromType?: AccessPointType;
  toType?: AccessPointType;
  fromId?: string;
  toId?: string;
  isContinuation?: boolean;
  distance: number;
  resultCode?: ResultCode;
  notes?: string;
  branchTaps?: BranchTapSeedInput[];
  qcStatus?: QcStatus;
  qcNotes?: string;
  createdAt: Date;
}

export interface AddBranchArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  address: ResolvedAddress;
  building?: string | null;
  lateralId: string;
  branchId: string;
  pipeSystem?: PipeSystem;
  fromType?: AccessPointType;
  toType?: AccessPointType;
  fromId?: string;
  toId?: string;
  isContinuation?: boolean;
  distance: number;
  resultCode?: ResultCode;
  qcStatus?: QcStatus;
  qcNotes?: string;
  notes?: string;
  createdAt: Date;
}

export interface AddCustomerAccessArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  address: ResolvedAddress;
  /** `HH:MM` (24h). Parsed into a Postgres TIME value. */
  attemptTime: string;
  outcome?: AccessOutcome;
  notes: string;
  createdAt: Date;
}

export interface AddLateralJettingRequestArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  address: ResolvedAddress;
  lateralId?: string;
  reason: string;
  dewatering?: boolean;
  plugRequired?: boolean;
  createdAt: Date;
}

export interface AddBranchJettingRequestArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  address: ResolvedAddress;
  lateralId?: string;
  branchId: string;
  reason: string;
  dewatering?: boolean;
  plugRequired?: boolean;
  createdAt: Date;
}

export interface AddMainlineJettingRequestArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  mainline: MainlineInput;
  pipeSystem?: PipeSystem;
  reason: string;
  dewatering?: boolean;
  plugRequired?: boolean;
  createdAt: Date;
}

export interface AddLateralJettingArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  address: ResolvedAddress;
  lateralId?: string;
  passes: number;
  plugUsed?: boolean;
  resultCode?: ResultCode;
  createdAt: Date;
}

export interface AddBranchJettingArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  address: ResolvedAddress;
  lateralId?: string;
  branchId: string;
  passes: number;
  plugUsed?: boolean;
  resultCode?: ResultCode;
  createdAt: Date;
}

export interface AddMainlineJettingArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  mainline: MainlineInput;
  pipeSystem?: PipeSystem;
  passes: number;
  plugUsed?: boolean;
  resultCode?: ResultCode;
  createdAt: Date;
}

export interface AddLateralCleanoutRequestArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  address: ResolvedAddress;
  lateralId?: string;
  reason: string;
  /** Inches. */
  lateralDepth: number;
  surfaceType?: SurfaceType;
  createdAt: Date;
}

export interface AddBranchCleanoutRequestArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  address: ResolvedAddress;
  lateralId?: string;
  branchId: string;
  reason: string;
  /** Inches. */
  lateralDepth: number;
  surfaceType?: SurfaceType;
  createdAt: Date;
}

export interface AddLateralCleanoutInstallArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  address: ResolvedAddress;
  lateralId?: string;
  installLocation: string;
  /** Inches; optional per spec. */
  depth?: number;
  materials: string;
  createdAt: Date;
}

export interface AddBranchCleanoutInstallArgs {
  submission: { id: number; userId: number };
  sortOrder: number;
  address: ResolvedAddress;
  lateralId?: string;
  branchId: string;
  installLocation: string;
  /** Inches; optional per spec. */
  depth?: number;
  materials: string;
  createdAt: Date;
}

// ============================================================================
// Factory
// ============================================================================

export function makeSeedHelpers({
  prisma,
  projectId,
}: {
  prisma: PrismaClient;
  projectId: number;
}) {
  function addHours(d: Date, n: number): Date {
    const out = new Date(d);
    out.setHours(out.getHours() + n);
    return out;
  }

  /** Apply optional seed-only QC fields (only meaningful for the 3
   *  inspection types — non-inspection entries silently skip the QC
   *  write since those columns don't exist on their typed children)
   *  and emit the per-entry audit row. Shared suffix for every `addX`
   *  helper. */
  async function applyBaseExtrasAndAudit(
    tx: PrismaTx,
    args: {
      entryId: number;
      entryType?: EntryType;
      userId: number;
      qcStatus?: QcStatus;
      qcNotes?: string;
      createdAt: Date;
    },
  ) {
    if (args.qcStatus !== undefined || args.qcNotes !== undefined) {
      const data = {
        qcStatus: args.qcStatus ?? null,
        qcNotes: args.qcNotes ?? null,
      };
      if (args.entryType === EntryType.mainline_inspection) {
        await tx.mainlineInspection.update({ where: { id: args.entryId }, data });
      } else if (args.entryType === EntryType.lateral_inspection) {
        await tx.lateralInspection.update({ where: { id: args.entryId }, data });
      } else if (args.entryType === EntryType.branch_inspection) {
        await tx.branchInspection.update({ where: { id: args.entryId }, data });
      }
      // Non-inspection entries: QC fields are not modeled on their
      // typed children. Silently drop any qc args from the seed.
    }
    await tx.event.create({
      data: {
        id: newEventId(),
        action: EventAction.submission_entry_finalized,
        targetType: EventTargetType.submission_entry,
        targetId: args.entryId,
        actorSource: EventActorSource.session,
        actorUserId: args.userId,
        actorTokenId: null,
        requestId: null,
        ip: null,
        userAgent: null,
        payload: {},
        payloadVersion: 1,
        recordedAt: args.createdAt,
      },
    });
  }

  async function createSubmission(args: CreateSubmissionArgs) {
    const submission = await prisma.submission.create({
      data: {
        workDate: args.date,
        userId: args.userId,
        truckId: args.truckId,
        projectId,
        status: args.status === "draft" ? SubmissionStatus.draft : SubmissionStatus.submitted,
        locked: args.status === "locked",
        // Non-draft rows stamp the submit instant at the work-day start, which
        // is before any cutoff → derives as on-time (matching the old hardcoded
        // `isLate: false`; lateness is derived now). Drafts aren't submitted.
        submittedAt: args.status === "draft" ? null : args.date,
        notes: args.notes ?? null,
        createdAt: addHours(args.date, 0),
      },
    });

    await prisma.event.create({
      data: {
        id: newEventId(),
        action: EventAction.submission_created,
        targetType: EventTargetType.submission,
        targetId: submission.id,
        actorSource: EventActorSource.session,
        actorUserId: args.userId,
        actorTokenId: null,
        requestId: null,
        ip: null,
        userAgent: null,
        payload: {},
        payloadVersion: 1,
        recordedAt: addHours(args.date, 0),
      },
    });

    if (args.status === "submitted" || args.status === "locked") {
      await prisma.event.create({
        data: {
          id: newEventId(),
          action: EventAction.submission_submitted,
          targetType: EventTargetType.submission,
          targetId: submission.id,
          actorSource: EventActorSource.session,
          actorUserId: args.userId,
          actorTokenId: null,
          requestId: null,
          ip: null,
          userAgent: null,
          payload: {},
          payloadVersion: 1,
          recordedAt: addHours(args.date, 10),
        },
      });
    }
    if (args.status === "locked") {
      await prisma.event.create({
        data: {
          id: newEventId(),
          action: EventAction.submission_locked,
          targetType: EventTargetType.submission,
          targetId: submission.id,
          actorSource: EventActorSource.session,
          actorUserId: args.userId,
          actorTokenId: null,
          requestId: null,
          ip: null,
          userAgent: null,
          payload: {},
          payloadVersion: 1,
          recordedAt: addHours(args.date, 36),
        },
      });
    }

    return submission;
  }

  async function addMainlineInspection(args: AddMainlineArgs) {
    return prisma.$transaction(async (tx) => {
      const taps = [];
      for (const t of args.taps) {
        taps.push({
          propertyId: await resolveProperty(
            tx,
            projectId,
            toAddressInput({
              ...t.address,
              latitude: t.latitudeOverride ?? t.address.latitude,
              longitude: t.longitudeOverride ?? t.address.longitude,
            }),
          ),
          building: t.building ?? t.address.building,
          lateralId: t.lateralId ?? "L1",
          location: t.location,
          obligationLevel: t.obligationLevel ?? TapObligationLevel.full,
        });
      }
      const id = await createMainlineInspection(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: args.notes ?? null,
        createdAt: args.createdAt,
        input: {
          pipeSystem: args.pipeSystem ?? PipeSystem.sewer,
          fromType: AccessPointType.MH,
          fromId: args.mainline.fromMH,
          toType: AccessPointType.MH,
          toId: args.mainline.toMH,
          direction: Direction.upstream,
          isContinuation: args.isContinuation ?? false,
          distance: args.mainline.distance,
          resultCode: args.resultCode ?? ResultCode.success,
          depthFrom: null,
          depthTo: null,
          visualOnly: false,
          taps,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        entryType: EntryType.mainline_inspection,
        userId: args.submission.userId,
        qcStatus: args.qcStatus,
        qcNotes: args.qcNotes,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addLateralInspection(args: AddLateralArgs) {
    return prisma.$transaction(async (tx) => {
      const lateralId = args.lateralId ?? "L1";
      const parentBuilding = args.building ?? args.address.building;
      const propertyId = await resolveProperty(tx, projectId, toAddressInput(args.address));
      const branches = [];
      for (const bt of args.branchTaps ?? []) {
        const destAddr = bt.destinationAddress ?? args.address;
        const destBuilding =
          bt.destinationBuilding !== undefined ? bt.destinationBuilding : parentBuilding;
        branches.push({
          propertyId: await resolveProperty(tx, projectId, toAddressInput(destAddr)),
          building: destBuilding,
          branchId: bt.branchId,
          location: bt.location,
          branchObligationLevel: bt.branchObligationLevel ?? BranchTapObligationLevel.requested,
        });
      }
      const id = await createLateralInspection(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: args.notes ?? null,
        createdAt: args.createdAt,
        input: {
          propertyId,
          building: parentBuilding,
          lateralId,
          pipeSystem: args.pipeSystem ?? PipeSystem.sewer,
          fromType: args.fromType ?? AccessPointType.M,
          fromId: args.fromId ?? "",
          toType: args.toType ?? AccessPointType.PL,
          toId: args.toId ?? "",
          direction: Direction.upstream,
          isContinuation: args.isContinuation ?? false,
          distance: args.distance,
          resultCode: args.resultCode ?? ResultCode.success,
          depthFrom: null,
          depthTo: null,
          visualOnly: false,
          permissionRequired: false,
          branches,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        entryType: EntryType.lateral_inspection,
        userId: args.submission.userId,
        qcStatus: args.qcStatus,
        qcNotes: args.qcNotes,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addBranchInspection(args: AddBranchArgs) {
    return prisma.$transaction(async (tx) => {
      const propertyId = await resolveProperty(tx, projectId, toAddressInput(args.address));
      const id = await createBranchInspection(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: args.notes ?? null,
        createdAt: args.createdAt,
        input: {
          propertyId,
          building: args.building ?? args.address.building,
          lateralId: args.lateralId,
          branchId: args.branchId,
          pipeSystem: args.pipeSystem ?? PipeSystem.sewer,
          fromType: args.fromType ?? AccessPointType.F,
          fromId: args.fromId ?? "",
          toType: args.toType ?? AccessPointType.B,
          toId: args.toId ?? args.branchId.replace(/^B/i, ""),
          direction: Direction.upstream,
          isContinuation: args.isContinuation ?? false,
          distance: args.distance,
          resultCode: args.resultCode ?? ResultCode.success,
          depthFrom: null,
          depthTo: null,
          visualOnly: false,
          permissionRequired: false,
          branches: [],
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        entryType: EntryType.branch_inspection,
        userId: args.submission.userId,
        qcStatus: args.qcStatus,
        qcNotes: args.qcNotes,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addCustomerAccess(args: AddCustomerAccessArgs) {
    return prisma.$transaction(async (tx) => {
      // attemptTime arg may be "HH:MM" or ISO-prefixed; normalize to HH:MM.
      // createCustomerAccess combines it with the submission's work-day in the
      // operating zone into the stored instant — the server owns that.
      const attemptTime = args.attemptTime.includes("T")
        ? args.attemptTime.slice(11, 16)
        : args.attemptTime;

      const propertyId = await resolveProperty(tx, projectId, toAddressInput(args.address));
      const id = await createCustomerAccess(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: args.notes,
        createdAt: args.createdAt,
        input: {
          propertyId,
          attemptTime,
          outcome: args.outcome ?? AccessOutcome.no_answer,
          scheduledReturn: null,
          contactName: null,
          contactPhone: null,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: args.submission.userId,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addLateralJettingRequest(args: AddLateralJettingRequestArgs) {
    return prisma.$transaction(async (tx) => {
      const propertyId = await resolveProperty(tx, projectId, toAddressInput(args.address));
      const id = await createLateralJettingRequest(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: null,
        createdAt: args.createdAt,
        input: {
          propertyId,
          lateralId: args.lateralId ?? "L1",
          // Whole-line run M→F (sewer), matching the form default.
          pipeSystem: PipeSystem.sewer,
          fromType: AccessPointType.M,
          fromId: "",
          toType: AccessPointType.F,
          toId: "",
          reason: args.reason,
          dewatering: args.dewatering ?? false,
          plugRequired: args.plugRequired ?? false,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: args.submission.userId,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addBranchJettingRequest(args: AddBranchJettingRequestArgs) {
    return prisma.$transaction(async (tx) => {
      const propertyId = await resolveProperty(tx, projectId, toAddressInput(args.address));
      const id = await createBranchJettingRequest(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: null,
        createdAt: args.createdAt,
        input: {
          propertyId,
          lateralId: args.lateralId ?? "L1",
          branchId: args.branchId,
          // Whole-branch run B→F (sewer): tap point on the lateral
          // (labeled by the branch id) to the foundation.
          pipeSystem: PipeSystem.sewer,
          fromType: AccessPointType.B,
          fromId: args.branchId,
          toType: AccessPointType.F,
          toId: "",
          reason: args.reason,
          dewatering: args.dewatering ?? false,
          plugRequired: args.plugRequired ?? false,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: args.submission.userId,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addMainlineJettingRequest(args: AddMainlineJettingRequestArgs) {
    return prisma.$transaction(async (tx) => {
      const id = await createMainlineJettingRequest(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: null,
        createdAt: args.createdAt,
        input: {
          pipeSystem: args.pipeSystem ?? PipeSystem.sewer,
          fromType: AccessPointType.MH,
          fromId: args.mainline.fromMH,
          toType: AccessPointType.MH,
          toId: args.mainline.toMH,
          reason: args.reason,
          dewatering: args.dewatering ?? false,
          plugRequired: args.plugRequired ?? false,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: args.submission.userId,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addLateralJetting(args: AddLateralJettingArgs) {
    return prisma.$transaction(async (tx) => {
      const propertyId = await resolveProperty(tx, projectId, toAddressInput(args.address));
      const id = await createLateralJetting(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: null,
        createdAt: args.createdAt,
        input: {
          propertyId,
          lateralId: args.lateralId ?? "L1",
          passes: args.passes,
          plugUsed: args.plugUsed ?? false,
          resultCode: args.resultCode ?? ResultCode.success,
          pressurePsi: 3500,
          flowGpm: 18,
          nozzleHead: NozzleHead.flusher,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: args.submission.userId,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addBranchJetting(args: AddBranchJettingArgs) {
    return prisma.$transaction(async (tx) => {
      const propertyId = await resolveProperty(tx, projectId, toAddressInput(args.address));
      const id = await createBranchJetting(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: null,
        createdAt: args.createdAt,
        input: {
          propertyId,
          lateralId: args.lateralId ?? "L1",
          branchId: args.branchId,
          passes: args.passes,
          plugUsed: args.plugUsed ?? false,
          resultCode: args.resultCode ?? ResultCode.success,
          pressurePsi: 3000,
          flowGpm: 12,
          nozzleHead: NozzleHead.penetrator,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: args.submission.userId,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addMainlineJetting(args: AddMainlineJettingArgs) {
    return prisma.$transaction(async (tx) => {
      const id = await createMainlineJetting(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: null,
        createdAt: args.createdAt,
        input: {
          pipeSystem: args.pipeSystem ?? PipeSystem.sewer,
          fromType: AccessPointType.MH,
          fromId: args.mainline.fromMH,
          toType: AccessPointType.MH,
          toId: args.mainline.toMH,
          passes: args.passes,
          plugUsed: args.plugUsed ?? false,
          resultCode: args.resultCode ?? ResultCode.success,
          pressurePsi: 4000,
          flowGpm: 60,
          nozzleHead: NozzleHead.rotary,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: args.submission.userId,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addLateralCleanoutRequest(args: AddLateralCleanoutRequestArgs) {
    return prisma.$transaction(async (tx) => {
      const propertyId = await resolveProperty(tx, projectId, toAddressInput(args.address));
      const id = await createLateralCleanoutRequest(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: null,
        createdAt: args.createdAt,
        input: {
          propertyId,
          lateralId: args.lateralId ?? "L1",
          lateralDepth: args.lateralDepth,
          surfaceType: args.surfaceType ?? SurfaceType.dirt,
          reason: args.reason,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: args.submission.userId,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addBranchCleanoutRequest(args: AddBranchCleanoutRequestArgs) {
    return prisma.$transaction(async (tx) => {
      const propertyId = await resolveProperty(tx, projectId, toAddressInput(args.address));
      const id = await createBranchCleanoutRequest(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: null,
        createdAt: args.createdAt,
        input: {
          propertyId,
          lateralId: args.lateralId ?? "L1",
          branchId: args.branchId,
          lateralDepth: args.lateralDepth,
          surfaceType: args.surfaceType ?? SurfaceType.dirt,
          reason: args.reason,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: args.submission.userId,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addLateralCleanoutInstall(args: AddLateralCleanoutInstallArgs) {
    return prisma.$transaction(async (tx) => {
      const propertyId = await resolveProperty(tx, projectId, toAddressInput(args.address));
      const id = await createLateralCleanoutInstall(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: null,
        createdAt: args.createdAt,
        input: {
          propertyId,
          lateralId: args.lateralId ?? "L1",
          installLocation: args.installLocation,
          depth: args.depth ?? null,
          materials: args.materials,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: args.submission.userId,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addBranchCleanoutInstall(args: AddBranchCleanoutInstallArgs) {
    return prisma.$transaction(async (tx) => {
      const propertyId = await resolveProperty(tx, projectId, toAddressInput(args.address));
      const id = await createBranchCleanoutInstall(tx, {
        submissionId: args.submission.id,
        projectId,
        sortOrder: args.sortOrder,
        notes: null,
        createdAt: args.createdAt,
        input: {
          propertyId,
          lateralId: args.lateralId ?? "L1",
          branchId: args.branchId,
          installLocation: args.installLocation,
          depth: args.depth ?? null,
          materials: args.materials,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: args.submission.userId,
        createdAt: args.createdAt,
      });
      return { id };
    });
  }

  async function addRepairRequest(
    submission: { id: number; userId: number },
    sortOrder: number,
    equipment: string,
    description: string,
    createdAt: Date,
  ) {
    return prisma.$transaction(async (tx) => {
      const id = await createRepairRequest(tx, {
        submissionId: submission.id,
        projectId,
        sortOrder,
        notes: null,
        createdAt,
        input: { equipmentAffected: equipment, description },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: submission.userId,
        createdAt,
      });
      return { id };
    });
  }

  async function addNote(
    submission: { id: number; userId: number },
    sortOrder: number,
    text: string,
    createdAt: Date,
  ) {
    return prisma.$transaction(async (tx) => {
      const id = await createNote(tx, {
        submissionId: submission.id,
        projectId,
        sortOrder,
        notes: null,
        createdAt,
        input: { text },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: submission.userId,
        createdAt,
      });
      return { id };
    });
  }

  async function addTrafficControl(
    submission: { id: number; userId: number },
    sortOrder: number,
    reason: string,
    createdAt: Date,
    mainline?: MainlineInput,
    pipeSystem?: PipeSystem,
  ) {
    return prisma.$transaction(async (tx) => {
      const id = await createTrafficControlRequest(tx, {
        submissionId: submission.id,
        projectId,
        sortOrder,
        notes: null,
        createdAt,
        input: {
          pipeSystem: pipeSystem ?? PipeSystem.sewer,
          accessType: AccessPointType.MH,
          accessId: mainline?.fromMH ?? "TC",
          reason,
        },
      });
      await applyBaseExtrasAndAudit(tx, {
        entryId: id,
        userId: submission.userId,
        createdAt,
      });
      return { id };
    });
  }

  return {
    createSubmission,
    addMainlineInspection,
    addLateralInspection,
    addBranchInspection,
    addCustomerAccess,
    addLateralJettingRequest,
    addBranchJettingRequest,
    addMainlineJettingRequest,
    addLateralJetting,
    addBranchJetting,
    addMainlineJetting,
    addLateralCleanoutRequest,
    addBranchCleanoutRequest,
    addLateralCleanoutInstall,
    addBranchCleanoutInstall,
    addRepairRequest,
    addNote,
    addTrafficControl,
  };
}
