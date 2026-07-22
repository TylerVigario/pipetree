import { Plus } from "lucide-react";
import { isPmPlusRole } from "@/lib/auth/guards";
import { ButtonLink } from "@/components/ui/button";
import { requireSessionUser } from "@/lib/auth/server-session";
import prisma from "@/lib/db";
import { EntryType, entryTypesByCategory, PipeSystem, SubmissionStatus } from "@/lib/enum-metadata";
import { PageHeader } from "@/components/ui/page-header";
import { formatRelativeTimeShort } from "@/lib/timezone";
import { ClientList } from "./client-list";

export default async function ClientsPage() {
  const user = await requireSessionUser();
  const isPmPlus = isPmPlusRole(user.role);

  const allClients = await prisma.client.findMany({
    orderBy: { name: "asc" },
    include: {
      projects: {
        select: {
          id: true,
          name: true,
          active: true,
          submissions: {
            where: { status: SubmissionStatus.submitted },
            select: {
              workDate: true,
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
      },
    },
  });

  const clients = allClients.map((c) => {
    let totalSewerFt = 0;
    let totalStormFt = 0;
    let totalLateralFt = 0;
    let activeProjects = 0;
    let totalSubmissions = 0;
    let lastActivity: Date | null = null;

    for (const p of c.projects) {
      if (p.active) activeProjects++;
      for (const s of p.submissions) {
        totalSubmissions++;
        if (!lastActivity || s.workDate > lastActivity) lastActivity = s.workDate;
        for (const e of s.entries) {
          if (e.entryType === EntryType.mainline_inspection && e.mainlineInspection) {
            const dist = e.mainlineInspection.distance;
            if (e.mainlineInspection.pipeSystem === PipeSystem.storm) totalStormFt += dist;
            else totalSewerFt += dist;
          } else if (e.entryType === EntryType.lateral_inspection && e.lateralInspection) {
            totalLateralFt += e.lateralInspection.distance;
          } else if (e.entryType === EntryType.branch_inspection && e.branchInspection) {
            totalLateralFt += e.branchInspection.distance;
          }
        }
      }
    }

    return {
      id: c.id,
      name: c.name,
      projectCount: c.projects.length,
      activeProjects,
      totalSewerFt,
      totalStormFt,
      totalLateralFt,
      totalSubmissions,
      lastActivity: lastActivity ? formatRelativeTimeShort(lastActivity) : null,
      projects: c.projects.map((p) => ({ id: p.id, name: p.name, active: p.active })),
    };
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title="Clients"
        count={allClients.length}
        actions={
          <ButtonLink href="/clients/new" variant="secondary">
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">New Client</span>
          </ButtonLink>
        }
      />
      <ClientList clients={clients} isPmPlus={isPmPlus} />
    </div>
  );
}
