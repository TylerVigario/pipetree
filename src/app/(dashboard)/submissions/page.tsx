import { redirect } from "next/navigation";
import { isEditorRole, isPmPlusRole } from "@/lib/auth/guards";
import Link from "next/link";
import { requireSessionUser } from "@/lib/auth/server-session";
import prisma from "@/lib/db";
import { SubmissionStatus } from "@/lib/enum-metadata";
import { listSubmissions, type SubmissionScope } from "@/lib/submissions/list-query";
import { PageHeader } from "@/components/ui/page-header";
import { ButtonLink } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SubmissionsFilter } from "@/components/submissions-filter";
import { formatCalendarDate, parseCalendarDate } from "@/lib/timezone";
import { getDisplayName } from "@/lib/name-utils";
import { Plus } from "lucide-react";

interface PageProps {
  searchParams: Promise<{
    page?: string;
    operators?: string;
    project?: string;
    startDate?: string;
    endDate?: string;
    status?: string; // "all" | "draft" | "submitted" | "archived"
  }>;
}

const PAGE_SIZE = 25;

export default async function SubmissionsPage({ searchParams }: PageProps) {
  const user = await requireSessionUser();

  if (!isEditorRole(user.role)) {
    redirect("/");
  }

  const isPmOrAbove = isPmPlusRole(user.role);
  const currentUserId = user.id;

  const params = await searchParams;
  const page = Math.max(1, parseInt(params.page || "1"));
  const operatorInitials = params.operators?.split(",").filter(Boolean) || [];
  const projectFilter = params.project || "";
  const startDate = params.startDate || "";
  const endDate = params.endDate || "";
  const statusFilter = params.status || "all";

  // Scope mirrors GET /api/submissions: operators see own + collaborator,
  // PM+ sees all and narrows via the operator filter below.
  const scope: SubmissionScope = isPmOrAbove ? "all" : { userId: currentUserId };

  // PM+ operator-initials filter → resolve to user IDs. Initials are a
  // page-edge convenience; the DAL filters by id.
  let operatorIds: number[] | undefined;
  if (isPmOrAbove && operatorInitials.length > 0) {
    const matchedUsers = await prisma.user.findMany({
      where: { initials: { in: operatorInitials } },
      select: { id: true },
    });
    operatorIds = matchedUsers.map((u) => u.id);
  }

  // "all" excludes archived; a specific status filters directly.
  const statusMap: Record<string, SubmissionStatus> = {
    draft: SubmissionStatus.draft,
    submitted: SubmissionStatus.submitted,
    archived: SubmissionStatus.archived,
  };

  const { data: logs, total: totalCount } = await listSubmissions(scope, {
    filters: {
      ...(statusFilter === "all"
        ? { includeArchived: false }
        : { status: statusMap[statusFilter] ?? SubmissionStatus.draft }),
      projectName: projectFilter || undefined,
      operatorIds,
      dateFrom: startDate ? parseCalendarDate(startDate) : undefined,
      dateTo: endDate ? parseCalendarDate(endDate) : undefined,
    },
    sort: "draftsFirst",
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });
  const totalPages = Math.ceil(totalCount / PAGE_SIZE);

  // Operators for filter dropdown — only shown to pm+. Include
  // users who have ever participated as owner OR collaborator,
  // mirroring the visibility OR-clause above so the filter can
  // surface operators who only ever collaborated.
  const operatorsRaw = isPmOrAbove
    ? await prisma.user.findMany({
        where: { OR: [{ submissions: { some: {} } }, { collaboratingOn: { some: {} } }] },
        select: { id: true, initials: true, firstName: true, lastName: true },
        orderBy: { initials: "asc" },
      })
    : [];
  const operators = operatorsRaw.map((op) => ({
    id: op.id,
    initials: op.initials,
    name: getDisplayName(op),
  }));

  const buildPaginationUrl = (pageNum: number) => {
    const p = new URLSearchParams();
    p.set("page", String(pageNum));
    if (operatorInitials.length > 0) p.set("operators", operatorInitials.join(","));
    if (projectFilter) p.set("project", projectFilter);
    if (startDate) p.set("startDate", startDate);
    if (endDate) p.set("endDate", endDate);
    if (statusFilter !== "all") p.set("status", statusFilter);
    return `/submissions?${p.toString()}`;
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Submissions"
        count={totalCount}
        actions={
          <ButtonLink href="/submissions/new" variant="secondary">
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">New Submission</span>
          </ButtonLink>
        }
      />

      <SubmissionsFilter operators={operators} />

      <div className="bg-white rounded-lg shadow overflow-hidden">
        {/* Table header */}
        <div
          className={`hidden sm:grid gap-4 px-6 py-3 bg-gray-50 border-b border-gray-200 text-xs font-medium text-gray-500 uppercase tracking-wider ${isPmOrAbove ? "grid-cols-12" : "grid-cols-10"}`}
        >
          <div className="col-span-2">Work Date</div>
          <div className={isPmOrAbove ? "col-span-3" : "col-span-4"}>Project</div>
          {isPmOrAbove && <div className="col-span-2">Operator</div>}
          <div className="col-span-2">Truck</div>
          <div className="col-span-2">Entries</div>
          <div className="col-span-1">Status</div>
        </div>

        {logs.length === 0 ? (
          <div className="px-6 py-8 text-center text-gray-500">
            {totalCount === 0 &&
            !projectFilter &&
            !startDate &&
            !endDate &&
            statusFilter === "all" ? (
              <div>
                <p>No submissions yet.</p>
                <Link
                  href="/submissions/new"
                  className="mt-3 inline-flex items-center gap-1.5 text-sm text-[#1e3a5f] hover:underline"
                >
                  <Plus className="w-4 h-4" />
                  Create your first log
                </Link>
              </div>
            ) : (
              "Nothing matches — try different filters"
            )}
          </div>
        ) : (
          <div className="divide-y divide-gray-200">
            {logs.map((log) => {
              const isDraft = log.status === SubmissionStatus.draft;
              const isArchived = log.status === SubmissionStatus.archived;
              const truckLabel = log.truck.name;

              return (
                <Link
                  key={log.id}
                  href={`/submissions/${log.id}`}
                  className={`block sm:grid gap-4 px-4 sm:px-6 py-3 sm:py-4 hover:bg-gray-50 active:bg-gray-100 transition-colors sm:items-center ${isPmOrAbove ? "sm:grid-cols-12" : "sm:grid-cols-10"} ${isDraft ? "bg-amber-50/40" : isArchived ? "bg-gray-50/60" : ""}`}
                >
                  {/* Mobile card */}
                  <div className="sm:hidden">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-gray-900 truncate">{log.project.name}</div>
                        <div className="text-sm text-gray-500 mt-0.5">
                          {formatCalendarDate(log.workDate)} · {log.user.initials} · {truckLabel}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="text-xs text-gray-500">
                          {log._count.entries} {log._count.entries === 1 ? "entry" : "entries"}
                        </span>
                        <Badge variant={isDraft ? "warning" : isArchived ? "neutral" : "success"}>
                          {isDraft ? "Draft" : isArchived ? "Archived" : "Submitted"}
                        </Badge>
                      </div>
                    </div>
                  </div>

                  {/* Desktop grid */}
                  <div className="hidden sm:block col-span-2 text-sm font-medium text-gray-900">
                    {formatCalendarDate(log.workDate)}
                  </div>
                  <div
                    className={`hidden sm:block ${isPmOrAbove ? "col-span-3" : "col-span-4"} text-sm font-medium text-gray-900`}
                  >
                    {log.project.name}
                  </div>
                  {isPmOrAbove && (
                    <div className="hidden sm:block col-span-2 text-sm text-gray-900">
                      {log.user.initials}
                    </div>
                  )}
                  <div className="hidden sm:block col-span-2 text-sm text-gray-500">
                    {truckLabel}
                  </div>
                  <div className="hidden sm:block col-span-2 text-sm text-gray-500">
                    {log._count.entries} {log._count.entries === 1 ? "entry" : "entries"}
                  </div>
                  <div className="hidden sm:flex col-span-1 items-center">
                    <Badge variant={isDraft ? "warning" : isArchived ? "neutral" : "success"}>
                      {isDraft ? "Draft" : isArchived ? "Archived" : "Submitted"}
                    </Badge>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <div className="text-sm text-gray-500">
            Page {page} of {totalPages}
          </div>
          <div className="flex gap-3">
            {page > 1 && (
              <ButtonLink href={buildPaginationUrl(page - 1)} variant="secondary" size="sm">
                Previous
              </ButtonLink>
            )}
            {page < totalPages && (
              <ButtonLink href={buildPaginationUrl(page + 1)} variant="secondary" size="sm">
                Next
              </ButtonLink>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
