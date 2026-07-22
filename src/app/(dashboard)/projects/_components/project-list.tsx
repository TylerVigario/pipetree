"use client";

import { useState, useMemo } from "react";
import { X, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { ProjectCard } from "./project-card";

const PAGE_SIZE = 24;
const STALLED_DAYS = 14;

type SortOption = "recent" | "footage" | "submissions" | "alpha";
type PhaseOption = "active" | "stalled" | "archived";

const phases: { value: PhaseOption; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "stalled", label: "Stalled" },
  { value: "archived", label: "Archived" },
];

const sorts: { value: SortOption; label: string }[] = [
  { value: "recent", label: "Recent activity" },
  { value: "footage", label: "Footage (month)" },
  { value: "submissions", label: "Most submissions" },
  { value: "alpha", label: "A\u2013Z" },
];

export interface ProjectData {
  id: number;
  name: string;
  active: boolean;
  clientId: number;
  clientName: string | null;
  submissionCount: number;
  operatorCount: number;
  /** ISO string or null */
  lastActivity: string | null;
  /** Pre-formatted relative string for display */
  lastActivityRelative: string | null;
  monthFt: number;
  monthSewerFt: number;
  monthStormFt: number;
  monthLateralFt: number;
}

interface ClientOption {
  id: number;
  name: string;
}

export function ProjectList({
  projects,
  clients,
}: {
  projects: ProjectData[];
  clients: ClientOption[];
}) {
  const [search, setSearch] = useState("");
  const [phase, setPhase] = useState<PhaseOption>("active");
  const [sort, setSort] = useState<SortOption>("recent");
  const [clientId, setClientId] = useState<number | null>(null);
  const [page, setPage] = useState(1);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const hasNonDefaultFilter = phase !== "active" || clientId !== null;

  const [stalledCutoff] = useState(() => Date.now() - STALLED_DAYS * 86_400_000);

  const filtered = useMemo(() => {
    let out = projects;

    if (search) {
      const q = search.toLowerCase();
      out = out.filter((p) => p.name.toLowerCase().includes(q));
    }
    if (clientId !== null) {
      out = out.filter((p) => p.clientId === clientId);
    }
    if (phase === "archived") {
      out = out.filter((p) => !p.active);
    } else if (phase === "stalled") {
      out = out.filter(
        (p) =>
          p.active && p.lastActivity !== null && new Date(p.lastActivity).getTime() < stalledCutoff,
      );
    } else {
      out = out.filter((p) => p.active);
    }

    const sorted = [...out];
    sorted.sort((a, b) => {
      if (sort === "footage") return b.monthFt - a.monthFt;
      if (sort === "submissions") return b.submissionCount - a.submissionCount;
      if (sort === "alpha") return a.name.localeCompare(b.name);
      const aTime = a.lastActivity ? new Date(a.lastActivity).getTime() : 0;
      const bTime = b.lastActivity ? new Date(b.lastActivity).getTime() : 0;
      return bTime - aTime;
    });

    return sorted;
  }, [projects, search, phase, sort, clientId, stalledCutoff]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const resetPage = () => setPage(1);

  return (
    <>
      {/* Search + Filters */}
      <div className="bg-white px-4 pt-3 pb-2 sm:pb-3.5 rounded-lg shadow space-y-2 sm:space-y-3">
        <div className="flex flex-col sm:flex-row gap-2 sm:gap-3">
          <div className="flex-1 sm:max-w-sm relative">
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                resetPage();
              }}
              placeholder="Search projects..."
              className="w-full px-3 py-1.5 pr-8 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  resetPage();
                }}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-gray-400 hover:text-gray-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <label className="hidden sm:flex items-center gap-2 text-sm text-gray-600 shrink-0 sm:ml-auto">
            Sort:
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as SortOption);
                resetPage();
              }}
              className="px-3 py-1.5 text-sm border border-gray-300 rounded-md bg-white"
            >
              {sorts.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Mobile: collapsible filters toggle + sort */}
        <div className="flex items-center justify-between gap-3 sm:hidden">
          <button
            type="button"
            onClick={() => setFiltersOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-sm font-medium px-3 py-1.5 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
          >
            <ChevronDown
              className={cn("w-3.5 h-3.5 transition-transform", !filtersOpen && "-rotate-90")}
            />
            Filters
            {hasNonDefaultFilter && (
              <span className="min-w-4 h-4 rounded-full bg-[#1e3a5f] text-white text-[10px] font-bold flex items-center justify-center px-1">
                {(phase !== "active" ? 1 : 0) + (clientId !== null ? 1 : 0)}
              </span>
            )}
          </button>
          <label className="flex items-center gap-1.5 text-xs text-gray-600">
            Sort:
            <select
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as SortOption);
                resetPage();
              }}
              className="px-2 py-1 text-xs border border-gray-300 rounded-md"
            >
              {sorts.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Filter chips — always on sm+, toggled on mobile */}
        <div
          className={cn(
            "sm:flex sm:flex-wrap sm:items-center sm:gap-3",
            filtersOpen ? "flex flex-wrap items-center gap-3" : "hidden",
          )}
        >
          <div className="flex items-center gap-2">
            {phases.map((p) => (
              <button
                key={p.value}
                onClick={() => {
                  setPhase(p.value);
                  resetPage();
                }}
                className={cn(
                  "px-3 py-1.5 text-sm font-medium rounded-md transition-colors",
                  phase === p.value
                    ? "bg-[#1e3a5f] text-white"
                    : "bg-gray-100 text-gray-600 hover:bg-gray-200",
                )}
              >
                {p.label}
              </button>
            ))}
          </div>

          {clients.length > 2 && (
            <select
              value={clientId ?? ""}
              onChange={(e) => {
                setClientId(e.target.value ? Number(e.target.value) : null);
                resetPage();
              }}
              className="px-2.5 py-1 text-sm border border-gray-300 rounded-md bg-white focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
            >
              <option value="">All clients</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* Project grid */}
      {visible.length === 0 ? (
        <div className="bg-white rounded-lg shadow py-12 text-center text-sm text-gray-500">
          {search || phase !== "active" || clientId !== null
            ? "No projects match the current filters."
            : "No projects yet."}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {visible.map((p) => (
            <ProjectCard
              key={p.id}
              id={p.id}
              name={p.name}
              clientName={p.clientName}
              monthFt={p.monthFt}
              monthSewerFt={p.monthSewerFt}
              monthStormFt={p.monthStormFt}
              monthLateralFt={p.monthLateralFt}
              submissionCount={p.submissionCount}
              operatorCount={p.operatorCount}
              lastActivityRelative={p.lastActivityRelative}
            />
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between">
          <div className="text-sm text-gray-500">
            Page {safePage} of {totalPages}
          </div>
          <div className="flex gap-2">
            {safePage > 1 && (
              <button
                onClick={() => setPage(safePage - 1)}
                className="px-3 py-1.5 text-sm border border-gray-300 rounded-md hover:bg-gray-50"
              >
                Previous
              </button>
            )}
            {safePage < totalPages && (
              <button
                onClick={() => setPage(safePage + 1)}
                className="px-3 py-1.5 text-sm border border-gray-300 rounded-md hover:bg-gray-50"
              >
                Next
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
