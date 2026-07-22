import { Plus } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { EntryType, entryTypesByCategory, PipeSystem, SubmissionStatus } from "@/lib/enum-metadata";
import prisma from "@/lib/db";
import { PageHeader } from "@/components/ui/page-header";
import { formatRelativeTimeShort, getStartOfMonth, toCalendarBoundary } from "@/lib/timezone";
import { ProjectList } from "./_components/project-list";

export default async function ProjectsPage() {
  // `workDate` is an `@db.Date` calendar day (UTC midnight); compare against the
  // month start projected onto its calendar day, not the operating-zone instant.
  const monthStart = toCalendarBoundary(getStartOfMonth());

  const allProjects = await prisma.project.findMany({
    include: {
      client: { select: { id: true, name: true } },
      submissions: {
        where: { status: SubmissionStatus.submitted },
        select: {
          workDate: true,
          userId: true,
          entries: {
            where: { entryType: { in: entryTypesByCategory("inspection") } },
            select: {
              entryType: true,
              mainlineInspection: { select: { distance: true, pipeSystem: true } },
              lateralInspection: { select: { distance: true } },
              branchInspection: { select: { distance: true } },
            },
          },
        },
      },
    },
  });

  // Build lightweight aggregates
  const projects = allProjects.map((p) => {
    const userIds = new Set<number>();
    let lastActivity: Date | null = null;
    let monthSewerFt = 0;
    let monthStormFt = 0;
    let monthLateralFt = 0;

    for (const sub of p.submissions) {
      userIds.add(sub.userId);
      if (!lastActivity || sub.workDate > lastActivity) lastActivity = sub.workDate;
      if (sub.workDate >= monthStart) {
        for (const entry of sub.entries) {
          if (entry.entryType === EntryType.mainline_inspection && entry.mainlineInspection) {
            const dist = entry.mainlineInspection.distance;
            if (entry.mainlineInspection.pipeSystem === PipeSystem.storm) monthStormFt += dist;
            else monthSewerFt += dist;
          } else if (entry.entryType === EntryType.lateral_inspection && entry.lateralInspection) {
            monthLateralFt += entry.lateralInspection.distance;
          } else if (entry.entryType === EntryType.branch_inspection && entry.branchInspection) {
            monthLateralFt += entry.branchInspection.distance;
          }
        }
      }
    }

    return {
      id: p.id,
      name: p.name,
      active: p.active,
      clientId: p.clientId,
      clientName: p.client?.name ?? null,
      submissionCount: p.submissions.length,
      operatorCount: userIds.size,
      lastActivity: lastActivity?.toISOString() ?? null,
      lastActivityRelative: lastActivity ? formatRelativeTimeShort(lastActivity) : null,
      monthFt: monthSewerFt + monthStormFt + monthLateralFt,
      monthSewerFt,
      monthStormFt,
      monthLateralFt,
    };
  });

  // Client list for filter dropdown
  const clientMap = new Map<number, { id: number; name: string }>();
  for (const p of allProjects) {
    if (p.client) clientMap.set(p.client.id, p.client);
  }
  const clients = Array.from(clientMap.values()).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Projects"
        count={allProjects.length}
        actions={
          <ButtonLink href="/projects/new" variant="secondary">
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">New Project</span>
          </ButtonLink>
        }
      />
      <ProjectList projects={projects} clients={clients} />
    </div>
  );
}
