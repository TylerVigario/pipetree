import Link from "next/link";

interface ProjectRow {
  id: number;
  name: string;
  totalFt: number;
  submissionCount: number;
  daysRemaining: number | null;
  completionPct: number;
}

interface ActiveProjectsProps {
  projects: ProjectRow[];
}

function daysLabel(d: number | null): string {
  if (d === null) return "—";
  if (d === 0) return "Done";
  return `~${d}d`;
}

function daysBadgeClass(d: number | null): string {
  const base = "text-xs px-2 py-0.5 rounded-full font-medium shrink-0";
  if (d === null) return `${base} bg-gray-100 text-gray-600`;
  if (d === 0) return `${base} bg-green-100 text-green-700`;
  if (d <= 3) return `${base} bg-amber-100 text-amber-700`;
  if (d <= 7) return `${base} bg-blue-100 text-blue-700`;
  return `${base} bg-gray-100 text-gray-600`;
}

function ProjectRowItem({ project }: { project: ProjectRow }) {
  return (
    <Link
      href={`/projects/${project.id}`}
      className="flex items-center gap-3 py-2 hover:bg-gray-50 -mx-2 px-2 rounded transition-colors"
    >
      <div className="min-w-0 flex-1">
        <div className="font-medium text-gray-900 truncate">{project.name}</div>
        <div className="text-xs text-gray-500">
          {project.totalFt.toLocaleString()} ft · {project.submissionCount}{" "}
          {project.submissionCount === 1 ? "submission" : "submissions"}
        </div>
      </div>
      <div className="hidden sm:flex flex-col items-end gap-1 w-20">
        <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-blue-600 rounded-full"
            style={{ width: `${project.completionPct}%` }}
          />
        </div>
        <div className="text-[10px] text-gray-500">{project.completionPct}%</div>
      </div>
      <span className={daysBadgeClass(project.daysRemaining)}>
        {daysLabel(project.daysRemaining)}
      </span>
    </Link>
  );
}

export function ActiveProjects({ projects }: ActiveProjectsProps) {
  if (projects.length === 0) {
    return (
      <div className="bg-white rounded-lg shadow p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-gray-500">Active Projects</h2>
          <Link href="/projects" className="text-xs text-blue-600 hover:underline">
            View all
          </Link>
        </div>
        <div className="text-sm text-gray-400 text-center py-4">No active projects this month.</div>
      </div>
    );
  }

  const visible = projects.slice(0, 8);
  const overflow = projects.length - visible.length;

  const wrappingUp = visible.filter((p) => p.daysRemaining !== null && p.daysRemaining <= 3);
  const active = visible.filter((p) => p.daysRemaining !== null && p.daysRemaining > 3);
  const justStarted = visible.filter((p) => p.daysRemaining === null);

  const groups: { label: string; rows: ProjectRow[] }[] = [
    { label: "Wrapping up", rows: wrappingUp },
    { label: "Active", rows: active },
    { label: "Just getting started", rows: justStarted },
  ].filter((g) => g.rows.length > 0);

  const showLabels = groups.length > 1;

  return (
    <div className="bg-white rounded-lg shadow p-4">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-medium text-gray-500">Active Projects</h2>
        <Link href="/projects" className="text-xs text-blue-600 hover:underline">
          View all
        </Link>
      </div>
      <div className="mt-2">
        {groups.map((group) => (
          <div key={group.label}>
            {showLabels && (
              <div className="text-[10px] text-gray-400 uppercase tracking-wide font-semibold mt-3 mb-1">
                {group.label}
              </div>
            )}
            {group.rows.map((project) => (
              <ProjectRowItem key={project.id} project={project} />
            ))}
          </div>
        ))}
      </div>
      {overflow > 0 && (
        <Link
          href="/projects"
          className="block text-center text-xs text-blue-600 hover:underline mt-3"
        >
          +{overflow} more {overflow === 1 ? "project" : "projects"}
        </Link>
      )}
    </div>
  );
}
