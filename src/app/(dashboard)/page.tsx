import { requireSessionUser } from "@/lib/auth/server-session";
import { isOperatorRole, isPmPlusRole } from "@/lib/auth/guards";
import prisma from "@/lib/db";
import { redirect } from "next/navigation";
import {
  getToday,
  getStartOfWeek,
  formatCalendarDate,
  toCalendarBoundary,
  addCalendarDays,
  parseTimeString,
  deriveIsLate,
} from "@/lib/timezone";
import { getSetting } from "@/lib/settings";
import { ButtonLink } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { getDisplayName } from "@/lib/name-utils";
import { Plus } from "lucide-react";
import {
  EntryType,
  entryTypesByCategory,
  PipeSystem,
  ResultCode,
  SubmissionStatus,
  UserRole,
} from "@/lib/enum-metadata";
import { computeProjectPace } from "@/lib/infrastructure/project-pace";
import { getProjectCompletion } from "@/lib/infrastructure/pipe-tree";
import NeedsAttention from "./_components/needs-attention";
import { TodayPanel } from "./_components/today-panel";
import { WeekTrend } from "./_components/week-trend";
import { ActiveProjects } from "./_components/active-projects";

// ============================================================================
// Helpers
// ============================================================================

interface FootageMetrics {
  sewerFt: number;
  stormFt: number;
  lateralFt: number;
  laterals: number;
  branches: number;
  addresses: number;
}

interface FootageEntry {
  entryType: EntryType;
  mainlineInspection: { distance: number; pipeSystem: PipeSystem } | null;
  lateralInspection: { distance: number; propertyId: number } | null;
  branchInspection: { distance: number; propertyId: number } | null;
}

function aggregateFootage(entries: FootageEntry[]): FootageMetrics {
  let sewerFt = 0;
  let stormFt = 0;
  let lateralFt = 0;
  let laterals = 0;
  let branches = 0;
  const addressSet = new Set<number>();

  for (const entry of entries) {
    if (entry.entryType === EntryType.mainline_inspection && entry.mainlineInspection) {
      const m = entry.mainlineInspection;
      if (m.pipeSystem === PipeSystem.storm) stormFt += m.distance;
      else sewerFt += m.distance;
    } else if (entry.entryType === EntryType.lateral_inspection && entry.lateralInspection) {
      const l = entry.lateralInspection;
      lateralFt += l.distance;
      laterals++;
      addressSet.add(l.propertyId);
    } else if (entry.entryType === EntryType.branch_inspection && entry.branchInspection) {
      const b = entry.branchInspection;
      lateralFt += b.distance;
      branches++;
      addressSet.add(b.propertyId);
    }
  }

  return { sewerFt, stormFt, lateralFt, laterals, branches, addresses: addressSet.size };
}

function getWeekLabel(weekStart: Date): string {
  const end = addCalendarDays(weekStart, 4); // Mon-Fri range
  const startStr = formatCalendarDate(weekStart, { month: "short", day: "numeric" });
  const endStr = formatCalendarDate(end, { day: "numeric" });
  return `${startStr}-${endStr}`;
}

const ACTION_ITEM_ENTRY_TYPES: EntryType[] = [
  ...entryTypesByCategory("jetting_request"),
  ...entryTypesByCategory("cleanout_request"),
  EntryType.traffic_control_request,
  EntryType.repair_request,
];

// ============================================================================
// Page
// ============================================================================

export default async function DashboardPage() {
  const user = await requireSessionUser();

  // Operators go to submissions; PM+ see the dashboard
  if (isOperatorRole(user.role)) redirect("/submissions");

  const canUpload = isPmPlusRole(user.role);

  // Date windows. These bound `workDate` (an `@db.Date` calendar day, UTC
  // midnight) both in Prisma `where` clauses and in-memory, so they're
  // calendar-day boundaries: take the operating-zone "now" / week-start, project
  // onto its calendar day (UTC midnight via toCalendarBoundary), and step in
  // whole days. Comparing an operating-zone instant directly would be off by the
  // zone offset.
  const today = toCalendarBoundary(getToday());
  const tomorrow = addCalendarDays(today, 1);

  const startOfWeek = toCalendarBoundary(getStartOfWeek());

  // 6 weeks ago for trend chart
  const sixWeeksAgo = addCalendarDays(startOfWeek, -5 * 7);

  // 14 days ago for "needs attention" verification window
  const fourteenDaysAgo = addCalendarDays(today, -14);

  // ==========================================
  // CONSOLIDATED FETCH
  // ==========================================

  const [
    todaysSubmissions,
    todaysDrafts,
    operators,
    sixWeekSubmissions,
    flaggedInspections,
    actionItemsByType,
  ] = await Promise.all([
    // Today's submitted (lightweight — for missing operators check)
    prisma.submission.findMany({
      where: { workDate: { gte: today, lt: tomorrow }, status: SubmissionStatus.submitted },
      select: { userId: true, workDate: true, submittedAt: true },
    }),

    // Today's drafts (for in-progress callout)
    prisma.submission.findMany({
      where: { workDate: { gte: today, lt: tomorrow }, status: SubmissionStatus.draft },
      include: {
        user: {
          select: { id: true, initials: true, firstName: true, lastName: true },
        },
        project: { select: { name: true } },
        _count: { select: { entries: true } },
      },
      orderBy: { updatedAt: "desc" },
    }),

    // Active operators (for missing-today detection)
    prisma.user.findMany({
      where: { active: true, role: UserRole.operator },
      orderBy: { initials: "asc" },
      select: { id: true, initials: true, firstName: true, lastName: true },
    }),

    // Single query: 6 weeks of submitted submissions with inspection
    // children — used for footage trend, today metrics, top operators,
    // and active project rollups.
    prisma.submission.findMany({
      where: { workDate: { gte: sixWeeksAgo, lt: tomorrow }, status: SubmissionStatus.submitted },
      include: {
        user: {
          select: { id: true, initials: true, firstName: true, lastName: true },
        },
        project: { select: { id: true, name: true, active: true } },
        entries: {
          where: { entryType: { in: entryTypesByCategory("inspection") } },
          select: {
            entryType: true,
            mainlineInspection: { select: { distance: true, pipeSystem: true } },
            lateralInspection: { select: { distance: true, propertyId: true } },
            branchInspection: { select: { distance: true, propertyId: true } },
          },
        },
      },
    }),

    // Flagged inspections needing review (last 14 days). Each typed
    // inspection child carries its own resultCode — union the three.
    Promise.all([
      prisma.mainlineInspection.findMany({
        where: {
          resultCode: { in: [ResultCode.questionable, ResultCode.unsuccessful] },
          entry: {
            submission: { workDate: { gte: fourteenDaysAgo }, status: SubmissionStatus.submitted },
          },
        },
        select: { resultCode: true },
      }),
      prisma.lateralInspection.findMany({
        where: {
          resultCode: { in: [ResultCode.questionable, ResultCode.unsuccessful] },
          entry: {
            submission: { workDate: { gte: fourteenDaysAgo }, status: SubmissionStatus.submitted },
          },
        },
        select: { resultCode: true },
      }),
      prisma.branchInspection.findMany({
        where: {
          resultCode: { in: [ResultCode.questionable, ResultCode.unsuccessful] },
          entry: {
            submission: { workDate: { gte: fourteenDaysAgo }, status: SubmissionStatus.submitted },
          },
        },
        select: { resultCode: true },
      }),
    ]).then(([m, l, b]) => [...m, ...l, ...b]),

    // Open action items grouped by entry type (no follow-up tracking yet — count all)
    prisma.submissionEntry.groupBy({
      by: ["entryType"],
      where: {
        entryType: { in: ACTION_ITEM_ENTRY_TYPES },
        submission: { workDate: { gte: fourteenDaysAgo }, status: SubmissionStatus.submitted },
      },
      _count: { _all: true },
    }),
  ]);

  // ==========================================
  // NEEDS ATTENTION METRICS
  // ==========================================

  const flaggedQuestionable = flaggedInspections.filter(
    (f) => f.resultCode === ResultCode.questionable,
  ).length;
  const flaggedUnsuccessful = flaggedInspections.filter(
    (f) => f.resultCode === ResultCode.unsuccessful,
  ).length;

  const actionTypeCounts: Partial<Record<EntryType, number>> = {};
  for (const row of actionItemsByType) {
    actionTypeCounts[row.entryType] = row._count?._all ?? 0;
  }
  const sumOf = (ids: readonly EntryType[]): number =>
    ids.reduce((acc, id) => acc + (actionTypeCounts[id] ?? 0), 0);

  const jettingTotal = sumOf(entryTypesByCategory("jetting_request"));
  const cleanoutTotal = sumOf(entryTypesByCategory("cleanout_request"));
  const trafficControlTotal = actionTypeCounts[EntryType.traffic_control_request] ?? 0;
  const repairTotal = actionTypeCounts[EntryType.repair_request] ?? 0;

  const submittedUserIds = new Set(todaysSubmissions.map((s) => s.userId));
  const draftUserIds = new Set(todaysDrafts.map((d) => d.userId));
  const missingOperators = operators.filter(
    (op) => !submittedUserIds.has(op.id) && !draftUserIds.has(op.id),
  );

  // ==========================================
  // TODAY METRICS
  // ==========================================

  const todaysEntries = sixWeekSubmissions
    .filter((s) => s.workDate >= today && s.workDate < tomorrow)
    .flatMap((s) => s.entries);
  const todayMetrics = aggregateFootage(todaysEntries);
  // Lateness is derived (no stored `isLate`): submit instant vs work-day + cutoff.
  const { hour: cutoffHour, minute: cutoffMinute } = parseTimeString(
    await getSetting("hardCutoffTime"),
  );
  const todayLate = todaysSubmissions.filter((s) =>
    deriveIsLate(s.workDate, s.submittedAt, cutoffHour, cutoffMinute),
  ).length;

  // Filter drafts to those whose owner hasn't submitted today
  const inProgressDrafts = todaysDrafts.filter((d) => !submittedUserIds.has(d.userId));

  // ==========================================
  // WEEK TREND (6 buckets)
  // ==========================================

  interface WeekBucket {
    label: string;
    start: Date;
    end: Date;
    sewerFt: number;
    stormFt: number;
    lateralFt: number;
    isCurrent: boolean;
  }

  const weekBuckets: WeekBucket[] = [];
  for (let i = 5; i >= 0; i--) {
    const wStart = addCalendarDays(startOfWeek, -i * 7);
    const wEnd = addCalendarDays(wStart, 7);
    weekBuckets.push({
      label: getWeekLabel(wStart),
      start: wStart,
      end: wEnd,
      sewerFt: 0,
      stormFt: 0,
      lateralFt: 0,
      isCurrent: i === 0,
    });
  }

  for (const sub of sixWeekSubmissions) {
    const bucket = weekBuckets.find((b) => sub.workDate >= b.start && sub.workDate < b.end);
    if (!bucket) continue;
    const m = aggregateFootage(sub.entries);
    bucket.sewerFt += m.sewerFt;
    bucket.stormFt += m.stormFt;
    bucket.lateralFt += m.lateralFt;
  }

  const thisWeekBucket = weekBuckets[weekBuckets.length - 1];
  const lastWeekBucket = weekBuckets[weekBuckets.length - 2];
  const thisWeekTotal = thisWeekBucket.sewerFt + thisWeekBucket.stormFt + thisWeekBucket.lateralFt;
  const lastWeekTotal = lastWeekBucket.sewerFt + lastWeekBucket.stormFt + lastWeekBucket.lateralFt;

  // ==========================================
  // TOP OPERATORS THIS WEEK
  // ==========================================

  const operatorWeekMap = new Map<
    number,
    { id: number; initials: string; name: string; totalFt: number }
  >();

  for (const sub of sixWeekSubmissions) {
    if (sub.workDate < startOfWeek) continue;
    const uid = sub.user.id;
    if (!operatorWeekMap.has(uid)) {
      operatorWeekMap.set(uid, {
        id: uid,
        initials: sub.user.initials,
        name: getDisplayName(sub.user),
        totalFt: 0,
      });
    }
    const m = aggregateFootage(sub.entries);
    operatorWeekMap.get(uid)!.totalFt += m.sewerFt + m.stormFt + m.lateralFt;
  }

  const topOperators = Array.from(operatorWeekMap.values())
    .sort((a, b) => b.totalFt - a.totalFt)
    .slice(0, 5);

  // ==========================================
  // ACTIVE PROJECTS (with pace + completion)
  // ==========================================

  // Build per-project aggregates from the last 6 weeks
  const projectMap = new Map<
    number,
    {
      id: number;
      name: string;
      active: boolean;
      totalFt: number;
      submissionCount: number;
    }
  >();

  for (const sub of sixWeekSubmissions) {
    const pid = sub.project.id;
    if (!projectMap.has(pid)) {
      projectMap.set(pid, {
        id: pid,
        name: sub.project.name,
        active: sub.project.active,
        totalFt: 0,
        submissionCount: 0,
      });
    }
    const p = projectMap.get(pid)!;
    p.submissionCount++;
    const m = aggregateFootage(sub.entries);
    p.totalFt += m.sewerFt + m.stormFt + m.lateralFt;
  }

  // Compute pace + completion for each in parallel
  const projectIds = Array.from(projectMap.keys());
  const projectExtras = await Promise.all(
    projectIds.map(async (pid) => {
      const [pace, completion] = await Promise.all([
        computeProjectPace(pid),
        getProjectCompletion(pid),
      ]);
      return { pid, daysRemaining: pace.daysRemaining, completionPct: completion.completionPct };
    }),
  );

  // Only show active projects in the Active Projects section.
  // Archived projects still contributed to stats above.
  const activeProjectIds = projectIds.filter((pid) => projectMap.get(pid)!.active);
  const projectRows = activeProjectIds
    .map((pid) => {
      const base = projectMap.get(pid)!;
      const extra = projectExtras.find((e) => e.pid === pid)!;
      return {
        id: base.id,
        name: base.name,
        totalFt: base.totalFt,
        submissionCount: base.submissionCount,
        daysRemaining: extra.daysRemaining,
        completionPct: extra.completionPct,
      };
    })
    .sort((a, b) => b.totalFt - a.totalFt);

  // ==========================================
  // RENDER
  // ==========================================

  return (
    <div className="space-y-6">
      <PageHeader
        title="Dashboard"
        subtitle={formatCalendarDate(today, { weekday: "long", month: "long", day: "numeric" })}
        actions={
          canUpload ? (
            <ButtonLink href="/submissions/new" variant="secondary">
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">New Submission</span>
            </ButtonLink>
          ) : undefined
        }
      />

      <NeedsAttention
        flaggedInspections={{
          total: flaggedInspections.length,
          questionable: flaggedQuestionable,
          unsuccessful: flaggedUnsuccessful,
        }}
        actionItems={{
          total: jettingTotal + cleanoutTotal + trafficControlTotal + repairTotal,
          jetting: jettingTotal,
          cleanout: cleanoutTotal,
          trafficControl: trafficControlTotal,
          repair: repairTotal,
        }}
        missingOperators={{
          count: missingOperators.length,
          initials: missingOperators.map((op) => op.initials),
        }}
      />

      <TodayPanel
        dateLabel={formatCalendarDate(today, { weekday: "short", month: "short", day: "numeric" })}
        footage={{
          sewerFt: todayMetrics.sewerFt,
          stormFt: todayMetrics.stormFt,
          lateralFt: todayMetrics.lateralFt,
          totalFt: todayMetrics.sewerFt + todayMetrics.stormFt + todayMetrics.lateralFt,
        }}
        counts={{
          laterals: todayMetrics.laterals,
          branches: todayMetrics.branches,
          addresses: todayMetrics.addresses,
        }}
        submitted={todaysSubmissions.length}
        late={todayLate}
        drafts={inProgressDrafts.map((d) => ({
          id: d.id,
          operatorName: getDisplayName(d.user),
          projectName: d.project.name,
          entryCount: d._count.entries,
        }))}
      />

      <WeekTrend
        weeks={weekBuckets.map((w) => ({
          label: w.label,
          sewerFt: w.sewerFt,
          stormFt: w.stormFt,
          lateralFt: w.lateralFt,
          isCurrent: w.isCurrent,
        }))}
        thisWeekTotal={thisWeekTotal}
        lastWeekTotal={lastWeekTotal}
        topOperators={topOperators}
      />

      <ActiveProjects projects={projectRows} />
    </div>
  );
}
