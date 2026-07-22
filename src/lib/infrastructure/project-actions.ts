/**
 * Project Action Items query layer.
 *
 * Sidecar to pipe-tree. Pipe-tree handles geometry (where pipes are,
 * what's inspected). project-actions handles human follow-up — what's
 * been requested, what's been completed, what's still open — keyed by
 * address so the addresses tab can join the two in memory.
 *
 * Resolution heuristics:
 *  - cleanout request → resolved when a cleanout_install entry exists
 *    for the same address+lateralId+branchId AFTER the request date
 *    (source: "install"), OR superseded when a later successful
 *    lateral inspection reaches F via the same lateralId (source:
 *    "inspection") — someone got through the pipe, request is moot.
 *  - jetting request → resolved when a jetting completion entry
 *    exists at the same location after the request date (source:
 *    "jetting"), OR superseded by a later successful lateral
 *    inspection (source: "inspection") — the camera pushed through
 *    so the blockage is gone.
 *  - customer access escalation → 3+ qualifying attempts ≥6h apart
 *
 * Supersession requires the caller to pass the `laterals` map from
 * `getLateralStatuses` / `getAddressStatuses`. Without it, only the
 * direct install/completion pairing runs (backwards compatible).
 */

import prisma from "@/lib/db";
import { getDisplayName } from "@/lib/name-utils";
import {
  ResultCode,
  SubmissionStatus,
  type AccessPointType,
  type AttachmentCategory,
  type CaptureSource,
  type FileType,
} from "@/lib/enum-metadata";
import type { LateralStatus } from "./pipe-tree/types";
import { lateralKey } from "./pipe-tree/helpers";

const CA_MIN_GAP_HOURS = 6;
const CA_ESCALATION_THRESHOLD = 3;

export interface ActionPhoto {
  id: number;
  filePath: string;
  fileName: string;
  fileSize: number;
  caption: string | null;
  category: AttachmentCategory;
  /** Drives thumb + viewer branching when these photos are passed into
   *  `PhotoStrip`. */
  fileType: FileType;
  // Capture metadata — see docs/entry/photo-capture.md. Lives on the
  // ImageMetadata sidecar relation since the Attachment refactor;
  // null when the attachment is not an image (or metadata not loaded).
  imageMetadata: {
    latitude: number | null;
    longitude: number | null;
    gpsAccuracy: number | null;
    heading: number | null;
    headingAccuracy: number | null;
    pitch: number | null;
    capturedAt: Date | string;
    captureSource: CaptureSource;
  } | null;
}

/**
 * How an action got resolved. `source` distinguishes direct
 * completion (install / jetting entry) from supersession by a
 * later successful inspection that made the request moot.
 */
export interface ActionResolution {
  date: Date;
  operator: string;
  source: "install" | "jetting" | "inspection";
}

export interface AddressAction {
  id: number;
  /** Submission that contains this entry — used to link from the addresses tab back to the source */
  submissionId: number;
  type: "cleanout_request" | "jetting_request" | "note";
  date: Date;
  operator: string;
  reason: string | null;
  notes: string | null;
  resolved: boolean;
  resolvedBy?: ActionResolution | null;
  lateralId: string | null;
  branchId: string | null;
  attachments: ActionPhoto[];
}

export interface CustomerAccessSummary {
  attempts: number;
  qualifyingEscalation: boolean;
  lastAttempt: Date | null;
}

export interface AddressActionBundle {
  cleanoutRequests: AddressAction[];
  jettingRequests: AddressAction[];
  customerAccess: CustomerAccessSummary;
  notes: AddressAction[];
  /** Unresolved cleanout + jetting requests */
  openCount: number;
  /** All requests + notes (for chip totals) */
  totalCount: number;
}

export interface MainlineJettingRequest {
  id: number;
  /** Submission containing this entry — used to link from the mainline tab back to source */
  submissionId: number;
  fromType: AccessPointType | null;
  fromId: string;
  toType: AccessPointType | null;
  toId: string;
  date: Date;
  operator: string;
  reason: string | null;
  resolved: boolean;
  attachments: ActionPhoto[];
}

export interface RepairRequestItem {
  id: number;
  equipment: string | null;
  reason: string | null;
  description: string | null;
  date: Date;
  operator: string;
  attachments: ActionPhoto[];
}

export interface ProjectActions {
  /** Keyed by `Property.id` (the canonical address identifier per project). */
  byAddress: Map<number, AddressActionBundle>;
  /** Mainline jetting requests not bound to a lateral/branch */
  mainlineJetting: MainlineJettingRequest[];
  /** Equipment/truck issues — not address-scoped */
  repairRequests: RepairRequestItem[];
  /** Project-wide totals for stats strip */
  totals: {
    openRequests: number;
    stalledAddresses: number; // open requests >7 days old
    escalatedAddresses: number;
    addressesWithActions: number;
  };
}

const STALE_DAYS = 7;

export async function getProjectActions(
  projectId: number,
  laterals?: Map<string, LateralStatus>,
): Promise<ProjectActions> {
  // Build a supersession index: `${house}|${street}|${lateralId}` →
  // the date of the latest elected success segment at that lateral.
  // If a cleanout or jetting request pre-dates that success, the
  // request is superseded — someone got through the pipe, so the
  // action is moot. Only runs when caller passed the laterals map.
  const latestSuccessByLateral = new Map<string, Date>();
  if (laterals) {
    for (const lat of laterals.values()) {
      let latest: Date | null = null;
      for (const seg of lat.segments) {
        for (const entry of seg.entries) {
          if (!entry.elected) continue;
          if (entry.resultCode !== ResultCode.success) continue;
          const d = new Date(entry.date);
          if (!latest || d > latest) latest = d;
        }
      }
      if (latest) {
        latestSuccessByLateral.set(lateralKey(lat.property.id, lat.lateralId), latest);
      }
    }
  }

  const resolveBySupersession = (req: {
    propertyId: number;
    lateralId: string | null;
    submission: { workDate: Date };
  }): Date | null => {
    if (!req.lateralId) return null;
    const latest = latestSuccessByLateral.get(lateralKey(req.propertyId, req.lateralId));
    if (!latest) return null;
    if (latest <= req.submission.workDate) return null;
    return latest;
  };

  // Query each typed child directly. Address-bearing types include
  // their `property` relation; everything carries `entry` with
  // submission + user + files for the resolution display.
  const submissionEntryWhere = {
    entry: { projectId, submission: { status: SubmissionStatus.submitted } },
  };
  const baseInclude = {
    entry: {
      include: {
        submission: {
          include: {
            user: { select: { initials: true, firstName: true, lastName: true } },
          },
        },
        attachments: {
          orderBy: [
            { category: "asc" as const },
            { createdAt: "asc" as const },
            { id: "asc" as const },
          ],
          include: { imageMetadata: true, pdfMetadata: true },
        },
      },
    },
  };

  const [
    lateralCleanoutReqs,
    branchCleanoutReqs,
    lateralCleanoutIns,
    branchCleanoutIns,
    mainlineJettingReqs,
    lateralJettingReqs,
    branchJettingReqs,
    mainlineJets,
    lateralJets,
    branchJets,
    caRows,
    repairRows,
    addressNoteRows,
  ] = await Promise.all([
    prisma.lateralCleanoutRequest.findMany({
      where: submissionEntryWhere,
      include: { ...baseInclude, property: true },
    }),
    prisma.branchCleanoutRequest.findMany({
      where: submissionEntryWhere,
      include: { ...baseInclude, property: true },
    }),
    prisma.lateralCleanoutInstall.findMany({
      where: submissionEntryWhere,
      include: { ...baseInclude, property: true },
    }),
    prisma.branchCleanoutInstall.findMany({
      where: submissionEntryWhere,
      include: { ...baseInclude, property: true },
    }),
    prisma.mainlineJettingRequest.findMany({
      where: submissionEntryWhere,
      include: baseInclude,
    }),
    prisma.lateralJettingRequest.findMany({
      where: submissionEntryWhere,
      include: { ...baseInclude, property: true },
    }),
    prisma.branchJettingRequest.findMany({
      where: submissionEntryWhere,
      include: { ...baseInclude, property: true },
    }),
    prisma.mainlineJetting.findMany({
      where: submissionEntryWhere,
      include: baseInclude,
    }),
    prisma.lateralJetting.findMany({
      where: submissionEntryWhere,
      include: { ...baseInclude, property: true },
    }),
    prisma.branchJetting.findMany({
      where: submissionEntryWhere,
      include: { ...baseInclude, property: true },
    }),
    prisma.customerAccess.findMany({
      where: submissionEntryWhere,
      include: { ...baseInclude, property: true },
    }),
    prisma.repairRequest.findMany({
      where: submissionEntryWhere,
      include: baseInclude,
    }),
    prisma.addressNote.findMany({
      where: submissionEntryWhere,
      include: { ...baseInclude, property: true },
    }),
  ]);

  const byAddress = new Map<number, AddressActionBundle>();

  const ensure = (key: number): AddressActionBundle => {
    let b = byAddress.get(key);
    if (!b) {
      b = {
        cleanoutRequests: [],
        jettingRequests: [],
        customerAccess: { attempts: 0, qualifyingEscalation: false, lastAttempt: null },
        notes: [],
        openCount: 0,
        totalCount: 0,
      };
      byAddress.set(key, b);
    }
    return b;
  };

  // ============================================================
  // Cleanout requests + install pairing
  // ============================================================
  // Lateral and branch variants pair against their matching install
  // type (lateral install for lateral request, branch install for
  // branch request). The address tuple is property-relation-driven.
  const pairLateralCleanout = (
    req: (typeof lateralCleanoutReqs)[number],
  ): ActionResolution | null => {
    const matching = lateralCleanoutIns.find(
      (inst) =>
        inst.propertyId === req.propertyId &&
        inst.lateralId === req.lateralId &&
        inst.entry.submission.workDate >= req.entry.submission.workDate,
    );
    if (matching) {
      return {
        date: matching.entry.submission.workDate,
        operator: getDisplayName(matching.entry.submission.user),
        source: "install",
      };
    }
    const supersedingDate = resolveBySupersession({
      propertyId: req.propertyId,
      lateralId: req.lateralId,
      submission: req.entry.submission,
    });
    return supersedingDate ? { date: supersedingDate, operator: "", source: "inspection" } : null;
  };

  const pairBranchCleanout = (
    req: (typeof branchCleanoutReqs)[number],
  ): ActionResolution | null => {
    const matching = branchCleanoutIns.find(
      (inst) =>
        inst.propertyId === req.propertyId &&
        inst.lateralId === req.lateralId &&
        inst.branchId === req.branchId &&
        inst.entry.submission.workDate >= req.entry.submission.workDate,
    );
    if (matching) {
      return {
        date: matching.entry.submission.workDate,
        operator: getDisplayName(matching.entry.submission.user),
        source: "install",
      };
    }
    const supersedingDate = resolveBySupersession({
      propertyId: req.propertyId,
      lateralId: req.lateralId,
      submission: req.entry.submission,
    });
    return supersedingDate ? { date: supersedingDate, operator: "", source: "inspection" } : null;
  };

  for (const req of lateralCleanoutReqs) {
    const key = req.propertyId;
    const resolvedBy = pairLateralCleanout(req);
    ensure(key).cleanoutRequests.push({
      id: req.id,
      submissionId: req.entry.submissionId,
      type: "cleanout_request",
      date: req.entry.submission.workDate,
      operator: getDisplayName(req.entry.submission.user),
      reason: req.reason,
      notes: req.entry.notes,
      resolved: resolvedBy !== null,
      resolvedBy,
      lateralId: req.lateralId,
      branchId: null,
      attachments: req.entry.attachments,
    });
  }

  for (const req of branchCleanoutReqs) {
    const key = req.propertyId;
    const resolvedBy = pairBranchCleanout(req);
    ensure(key).cleanoutRequests.push({
      id: req.id,
      submissionId: req.entry.submissionId,
      type: "cleanout_request",
      date: req.entry.submission.workDate,
      operator: getDisplayName(req.entry.submission.user),
      reason: req.reason,
      notes: req.entry.notes,
      resolved: resolvedBy !== null,
      resolvedBy,
      lateralId: req.lateralId,
      branchId: req.branchId,
      attachments: req.entry.attachments,
    });
  }

  // ============================================================
  // Jetting requests + completion pairing — split by pipe shape
  // ============================================================
  const mainlineJetting: MainlineJettingRequest[] = [];

  for (const req of mainlineJettingReqs) {
    const matchingDone = mainlineJets.find(
      (j) =>
        j.fromType === req.fromType &&
        j.fromId === req.fromId &&
        j.toType === req.toType &&
        j.toId === req.toId &&
        j.entry.submission.workDate >= req.entry.submission.workDate,
    );
    mainlineJetting.push({
      id: req.id,
      submissionId: req.entry.submissionId,
      fromType: req.fromType,
      fromId: req.fromId,
      toType: req.toType,
      toId: req.toId,
      date: req.entry.submission.workDate,
      operator: getDisplayName(req.entry.submission.user),
      reason: req.reason,
      resolved: !!matchingDone,
      attachments: req.entry.attachments,
    });
  }

  for (const req of lateralJettingReqs) {
    const key = req.propertyId;
    const matchingDone = lateralJets.find(
      (j) =>
        j.propertyId === req.propertyId &&
        j.lateralId === req.lateralId &&
        j.entry.submission.workDate >= req.entry.submission.workDate,
    );
    let resolvedBy: ActionResolution | null = null;
    if (matchingDone) {
      resolvedBy = {
        date: matchingDone.entry.submission.workDate,
        operator: getDisplayName(matchingDone.entry.submission.user),
        source: "jetting",
      };
    } else {
      const supersedingDate = resolveBySupersession({
        propertyId: req.propertyId,
        lateralId: req.lateralId,
        submission: req.entry.submission,
      });
      if (supersedingDate) {
        resolvedBy = { date: supersedingDate, operator: "", source: "inspection" };
      }
    }
    ensure(key).jettingRequests.push({
      id: req.id,
      submissionId: req.entry.submissionId,
      type: "jetting_request",
      date: req.entry.submission.workDate,
      operator: getDisplayName(req.entry.submission.user),
      reason: req.reason,
      notes: req.entry.notes,
      resolved: resolvedBy !== null,
      resolvedBy,
      lateralId: req.lateralId,
      branchId: null,
      attachments: req.entry.attachments,
    });
  }

  for (const req of branchJettingReqs) {
    const key = req.propertyId;
    const matchingDone = branchJets.find(
      (j) =>
        j.propertyId === req.propertyId &&
        j.lateralId === req.lateralId &&
        j.branchId === req.branchId &&
        j.entry.submission.workDate >= req.entry.submission.workDate,
    );
    let resolvedBy: ActionResolution | null = null;
    if (matchingDone) {
      resolvedBy = {
        date: matchingDone.entry.submission.workDate,
        operator: getDisplayName(matchingDone.entry.submission.user),
        source: "jetting",
      };
    } else {
      const supersedingDate = resolveBySupersession({
        propertyId: req.propertyId,
        lateralId: req.lateralId,
        submission: req.entry.submission,
      });
      if (supersedingDate) {
        resolvedBy = { date: supersedingDate, operator: "", source: "inspection" };
      }
    }
    ensure(key).jettingRequests.push({
      id: req.id,
      submissionId: req.entry.submissionId,
      type: "jetting_request",
      date: req.entry.submission.workDate,
      operator: getDisplayName(req.entry.submission.user),
      reason: req.reason,
      notes: req.entry.notes,
      resolved: resolvedBy !== null,
      resolvedBy,
      lateralId: req.lateralId,
      branchId: req.branchId,
      attachments: req.entry.attachments,
    });
  }

  // ============================================================
  // Customer access — count attempts + detect escalation
  // ============================================================
  const caByAddress = new Map<number, typeof caRows>();
  for (const ca of caRows) {
    const key = ca.propertyId;
    if (!caByAddress.has(key)) caByAddress.set(key, []);
    caByAddress.get(key)!.push(ca);
  }

  for (const [key, attempts] of caByAddress) {
    const bundle = ensure(key);

    // attemptedAt is a full instant, so chronological order + gaps fall out
    // directly — no reconstructing a moment from the work-day + a time-of-day.
    const sorted = [...attempts].sort((a, b) => a.attemptedAt.getTime() - b.attemptedAt.getTime());

    let qualifying = sorted.length > 0 ? 1 : 0;
    for (let i = 1; i < sorted.length; i++) {
      const gapHours =
        (sorted[i].attemptedAt.getTime() - sorted[i - 1].attemptedAt.getTime()) / 3_600_000;
      if (gapHours >= CA_MIN_GAP_HOURS) qualifying++;
    }

    bundle.customerAccess = {
      attempts: sorted.length,
      qualifyingEscalation: qualifying >= CA_ESCALATION_THRESHOLD,
      lastAttempt: sorted[sorted.length - 1]?.entry.submission.workDate ?? null,
    };
  }

  // ============================================================
  // Notes — only address-scoped (AddressNote) go to bundle.
  // Project-wide Note rows aren't address-bound.
  // ============================================================
  for (const note of addressNoteRows) {
    const key = note.propertyId;
    ensure(key).notes.push({
      id: note.id,
      submissionId: note.entry.submissionId,
      type: "note",
      date: note.entry.submission.workDate,
      operator: getDisplayName(note.entry.submission.user),
      reason: null,
      notes: note.text,
      resolved: false,
      lateralId: null,
      branchId: null,
      attachments: note.entry.attachments,
    });
  }

  // ============================================================
  // Compute openCount / totalCount per bundle
  // ============================================================
  const now = Date.now();
  const staleThreshold = now - STALE_DAYS * 86_400_000;
  let stalledAddresses = 0;
  let openRequestsTotal = 0;
  let escalatedAddresses = 0;

  for (const bundle of byAddress.values()) {
    const openCleanouts = bundle.cleanoutRequests.filter((c) => !c.resolved);
    const openJets = bundle.jettingRequests.filter((j) => !j.resolved);
    bundle.openCount = openCleanouts.length + openJets.length;
    bundle.totalCount =
      bundle.cleanoutRequests.length +
      bundle.jettingRequests.length +
      bundle.notes.length +
      (bundle.customerAccess.attempts > 0 ? 1 : 0);

    openRequestsTotal += bundle.openCount;

    const hasStale = [...openCleanouts, ...openJets].some((a) => a.date.getTime() < staleThreshold);
    if (hasStale) stalledAddresses++;
    if (bundle.customerAccess.qualifyingEscalation) escalatedAddresses++;
  }

  // Repair requests (project-level — equipment-scoped, no locator).
  const repairRequests: RepairRequestItem[] = repairRows.map((r) => ({
    id: r.id,
    equipment: r.equipmentAffected,
    reason: null,
    description: r.description,
    date: r.entry.submission.workDate,
    operator: getDisplayName(r.entry.submission.user),
    attachments: r.entry.attachments,
  }));

  return {
    byAddress,
    mainlineJetting,
    repairRequests,
    totals: {
      openRequests: openRequestsTotal,
      stalledAddresses,
      escalatedAddresses,
      addressesWithActions: byAddress.size,
    },
  };
}
