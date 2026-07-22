/**
 * Project pace calculation — derives workDays, per-day throughput, and
 * days remaining from pipe-tree completion data + submission history.
 *
 * Rates are computed per-phase: mainline rate uses only days that
 * included mainline inspections, address rate uses only days that
 * included lateral or branch inspections. This avoids diluting one
 * workstream's velocity with days spent on the other — mainline and
 * lateral work happen in distinct project phases.
 *
 * Days remaining = max of the two workstream projections, since the
 * project isn't done until both finish.
 */

import prisma from "@/lib/db";
import { getProjectCompletion } from "@/lib/infrastructure/pipe-tree";
import { EntryType, entryTypesByCategory, SubmissionStatus } from "@/lib/enum-metadata";

export interface ProjectPace {
  workDays: number;
  firstDay: string | null;
  lastDay: string | null;
  /** Passing mainline segments / days with mainline inspections */
  mainlineSegsPerDay: number;
  /** Complete laterals (includes branches — offshoots counted with their parent) / push days */
  lateralsPerDay: number;
  /** null when no work days yet, 0 when complete */
  daysRemaining: number | null;
}

export async function computeProjectPace(projectId: number): Promise<ProjectPace> {
  const [completion, submissions] = await Promise.all([
    getProjectCompletion(projectId),
    prisma.submission.findMany({
      where: { projectId, status: SubmissionStatus.submitted },
      select: {
        workDate: true,
        entries: {
          where: { entryType: { in: entryTypesByCategory("inspection") } },
          select: { entryType: true },
        },
      },
    }),
  ]);

  // Partition work days by inspection type
  const allDays = new Set<string>();
  const mainlineDays = new Set<string>();
  const addressDays = new Set<string>();

  for (const sub of submissions) {
    const day = sub.workDate.toISOString().slice(0, 10);
    allDays.add(day);
    for (const entry of sub.entries) {
      if (entry.entryType === EntryType.mainline_inspection) {
        mainlineDays.add(day);
      } else if (
        entry.entryType === EntryType.lateral_inspection ||
        entry.entryType === EntryType.branch_inspection
      ) {
        addressDays.add(day);
      }
    }
  }

  const workDays = allDays.size;
  const dates = Array.from(allDays).sort();
  const firstDay = dates[0] ?? null;
  const lastDay = dates[dates.length - 1] ?? null;

  // Per-phase rates
  const mainlineSegsPerDay =
    mainlineDays.size > 0
      ? Math.round((completion.mainline.complete / mainlineDays.size) * 10) / 10
      : 0;
  const lateralDone = completion.laterals.complete + completion.branches.complete;
  const lateralTotal = completion.laterals.total + completion.branches.total;
  const lateralsPerDay =
    addressDays.size > 0 ? Math.round((lateralDone / addressDays.size) * 10) / 10 : 0;

  // Days remaining = max of the two projections (both must finish)
  const mainlineRemaining = completion.mainline.total - completion.mainline.complete;
  const lateralRemaining = lateralTotal - lateralDone;

  const mainlineDaysLeft =
    mainlineSegsPerDay > 0 ? Math.ceil(mainlineRemaining / mainlineSegsPerDay) : null;
  const lateralDaysLeft = lateralsPerDay > 0 ? Math.ceil(lateralRemaining / lateralsPerDay) : null;

  let daysRemaining: number | null;
  if (mainlineDaysLeft === null && lateralDaysLeft === null) {
    daysRemaining = null;
  } else {
    daysRemaining = Math.max(mainlineDaysLeft ?? 0, lateralDaysLeft ?? 0);
  }

  return {
    workDays,
    firstDay,
    lastDay,
    mainlineSegsPerDay,
    lateralsPerDay,
    daysRemaining,
  };
}
