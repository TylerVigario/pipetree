/**
 * Build a rich stats summary for a submission — used by the submission received email.
 *
 * One canonical entry-list query (`loadSubmissionEntries`) + per-row
 * dispatch via `entries/format` accessors. Adding a new entry type
 * means updating those primitives once, not editing this file.
 *
 * Computes:
 * - Footage breakdown (mainline sewer/storm, lateral, branch)
 * - Entry counts (inspections, taps, action items)
 * - Result mix (success/questionable/unsuccessful)
 * - Action items list (requests needing PM attention)
 * - Flagged entries (questionable/unsuccessful with notes)
 */

import prisma from "@/lib/db";
import { formatAccessPointById } from "@/lib/access-points/access-points";
import { getDisplayName } from "@/lib/name-utils";
import { formatTime, TIMEZONE, now, deriveIsLate, parseTimeString } from "@/lib/timezone";
import { getSetting } from "@/lib/settings";
import { PipeSystem, ResultCode } from "@/lib/enum-metadata";
import { loadSubmissionEntries } from "./entries/load";
import {
  entryProperty,
  entryBuilding,
  entryDirection,
  entryResultCode,
  formatAddress,
} from "./entries/format";

export interface ActionItem {
  type: "jetting_request" | "cleanout_request" | "traffic_control" | "repair_request";
  label: string;
  icon: string;
  description: string;
}

export interface FlaggedEntry {
  label: string;
  resultCode: ResultCode;
  notes: string;
}

export interface SubmissionStats {
  // Header
  submissionId: number;
  operatorInitials: string;
  operatorName: string;
  project: string;
  dateStr: string;
  submittedTimeStr: string;
  truckName: string | null;
  secondaryOperators: string[];
  isLate: boolean;

  footage: {
    mainlineSewerFt: number;
    mainlineStormFt: number;
    lateralFt: number;
    branchFt: number;
    totalFt: number;
  };
  counts: {
    inspections: number;
    tapsDiscovered: number;
    actionItems: number;
  };
  results: {
    success: number;
    questionable: number;
    unsuccessful: number;
  };
  actionItems: ActionItem[];
  flaggedEntries: FlaggedEntry[];
  addressesTouched?: number;
  /** Project-level context (populated for received emails, not drafts) */
  projectCompletion?: {
    completionPct: number;
    addressesDone: number;
    addressesTotal: number;
    mainlineComplete: number;
    mainlineTotal: number;
  };
}

const NOTES_MAX_LEN = 100;

function truncateNotes(notes: string | null): string {
  if (!notes) return "";
  const trimmed = notes.trim();
  if (trimmed.length <= NOTES_MAX_LEN) return trimmed;
  return trimmed.slice(0, NOTES_MAX_LEN - 1).trimEnd() + "…";
}

export async function buildSubmissionStats(submissionId: number): Promise<SubmissionStats | null> {
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    include: {
      user: true,
      project: { select: { name: true } },
      truck: { select: { name: true } },
    },
  });
  if (!submission) return null;

  // Lateness is derived (no stored `isLate`): the submit instant vs the
  // work-day + the hard cutoff. See `deriveIsLate`.
  const { hour, minute } = parseTimeString(await getSetting("hardCutoffTime"));
  const isLate = deriveIsLate(submission.workDate, submission.submittedAt, hour, minute);

  const dateStr = submission.workDate.toLocaleDateString("en-US", {
    timeZone: TIMEZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const submittedTimeStr = formatTime(submission.submittedAt ?? now(), {
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });

  const entries = await loadSubmissionEntries(submissionId);

  const footage = {
    mainlineSewerFt: 0,
    mainlineStormFt: 0,
    lateralFt: 0,
    branchFt: 0,
    totalFt: 0,
  };
  const counts = { inspections: 0, tapsDiscovered: 0, actionItems: 0 };
  const results = { success: 0, questionable: 0, unsuccessful: 0 };
  const actionItems: ActionItem[] = [];
  const flaggedEntries: FlaggedEntry[] = [];
  const addressSet = new Set<number>();

  const tally = (resultCode: ResultCode | null) => {
    if (resultCode === ResultCode.success) results.success++;
    else if (resultCode === ResultCode.questionable) results.questionable++;
    else if (resultCode === ResultCode.unsuccessful) results.unsuccessful++;
  };

  const flagInspection = (loaded: (typeof entries)[number], label: string) => {
    const rc = entryResultCode(loaded);
    const notes = loaded.entry.notes;
    if (
      (rc === ResultCode.questionable || rc === ResultCode.unsuccessful) &&
      notes?.trim() &&
      rc != null
    ) {
      flaggedEntries.push({ label, resultCode: rc, notes: truncateNotes(notes) });
    }
  };

  for (const e of entries) {
    const property = entryProperty(e);
    if (property) addressSet.add(property.id);

    switch (e.kind) {
      case "mainlineInspection": {
        counts.inspections++;
        if (e.pipeSystem === PipeSystem.storm) footage.mainlineStormFt += e.distance;
        else footage.mainlineSewerFt += e.distance;
        counts.tapsDiscovered += e.entry.mainlineTaps.length;
        tally(e.resultCode);
        const dir = entryDirection(e);
        if (dir) {
          const from = formatAccessPointById(dir.fromType, dir.fromId);
          const to = formatAccessPointById(dir.toType, dir.toId);
          flagInspection(e, `${from || "?"} → ${to || "?"}`);
        }
        break;
      }
      case "lateralInspection": {
        counts.inspections++;
        footage.lateralFt += e.distance;
        counts.tapsDiscovered += e.entry.branchTaps.length;
        tally(e.resultCode);
        const addr = formatAddress(property, entryBuilding(e));
        flagInspection(e, `Lateral ${e.lateralId} · ${addr}`);
        break;
      }
      case "branchInspection": {
        counts.inspections++;
        footage.branchFt += e.distance;
        counts.tapsDiscovered += e.entry.branchTaps.length;
        tally(e.resultCode);
        const addr = formatAddress(property, entryBuilding(e));
        flagInspection(e, `Branch ${e.branchId} · ${addr}`);
        break;
      }
      case "mainlineJettingRequest": {
        counts.actionItems++;
        const dir = entryDirection(e)!;
        const from = formatAccessPointById(dir.fromType, dir.fromId);
        const to = formatAccessPointById(dir.toType, dir.toId);
        const reasonText = e.entry.notes ?? e.reason;
        actionItems.push({
          type: "jetting_request",
          label: "Jetting request",
          icon: "🚛",
          description: [`${from} → ${to}`, reasonText ? `"${truncateNotes(reasonText)}"` : null]
            .filter((p): p is string => Boolean(p))
            .join(" · "),
        });
        break;
      }
      case "lateralJettingRequest": {
        counts.actionItems++;
        const addr = formatAddress(property, null);
        const reasonText = e.entry.notes ?? e.reason;
        actionItems.push({
          type: "jetting_request",
          label: "Jetting request",
          icon: "🚛",
          description: [addr, reasonText ? `"${truncateNotes(reasonText)}"` : null]
            .filter((p): p is string => Boolean(p))
            .join(" · "),
        });
        break;
      }
      case "branchJettingRequest": {
        counts.actionItems++;
        const addr = formatAddress(property, null);
        const reasonText = e.entry.notes ?? e.reason;
        actionItems.push({
          type: "jetting_request",
          label: "Jetting request",
          icon: "🚛",
          description: [
            `${addr} · ${e.lateralId} · ${e.branchId}`,
            reasonText ? `"${truncateNotes(reasonText)}"` : null,
          ]
            .filter((p): p is string => Boolean(p))
            .join(" · "),
        });
        break;
      }
      case "lateralCleanoutRequest": {
        counts.actionItems++;
        const addr = formatAddress(property, null);
        actionItems.push({
          type: "cleanout_request",
          label: "Cleanout request",
          icon: "🚽",
          description: [addr, `"${truncateNotes(e.entry.notes ?? e.reason)}"`].join(" · "),
        });
        break;
      }
      case "branchCleanoutRequest": {
        counts.actionItems++;
        const addr = formatAddress(property, null);
        actionItems.push({
          type: "cleanout_request",
          label: "Cleanout request",
          icon: "🚽",
          description: [
            `${addr} · ${e.lateralId} · ${e.branchId}`,
            `"${truncateNotes(e.entry.notes ?? e.reason)}"`,
          ].join(" · "),
        });
        break;
      }
      case "trafficControlRequest": {
        counts.actionItems++;
        const ap = formatAccessPointById(e.accessType, e.accessId);
        actionItems.push({
          type: "traffic_control",
          label: "Traffic control request",
          icon: "🚧",
          description: [ap, `"${truncateNotes(e.entry.notes ?? e.reason)}"`].join(" · "),
        });
        break;
      }
      case "repairRequest": {
        counts.actionItems++;
        actionItems.push({
          type: "repair_request",
          label: "Repair request",
          icon: "🔧",
          description: [
            e.equipmentAffected,
            `"${truncateNotes(e.entry.notes ?? e.description)}"`,
          ].join(" · "),
        });
        break;
      }
      // Other kinds (mainlineJetting, *Cleaning, *CleanoutInstall, customerAccess,
      // note, addressNote, *Jetting completions) don't contribute to the
      // current stats summary. tally(entryResultCode(e)) where applicable
      // is intentionally omitted to preserve the pre-refactor counts.
      default:
        break;
    }
  }

  footage.totalFt =
    footage.mainlineSewerFt + footage.mainlineStormFt + footage.lateralFt + footage.branchFt;

  return {
    submissionId: submission.id,
    operatorInitials: submission.user.initials,
    operatorName: getDisplayName(submission.user),
    project: submission.project.name,
    dateStr,
    submittedTimeStr,
    truckName: submission.truck?.name ?? null,
    secondaryOperators: [],
    isLate,
    footage,
    counts,
    results,
    actionItems,
    flaggedEntries,
    addressesTouched: addressSet.size > 0 ? addressSet.size : undefined,
  };
}
