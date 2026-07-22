"use client";

import { useState, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, Pencil, Check, X } from "lucide-react";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 25;

type SortOption = "activity" | "name" | "footage" | "projects";

const sorts: { value: SortOption; label: string }[] = [
  { value: "activity", label: "Recent activity" },
  { value: "name", label: "A\u2013Z" },
  { value: "footage", label: "Most footage" },
  { value: "projects", label: "Most projects" },
];

interface ClientProject {
  id: number;
  name: string;
  active: boolean;
}

interface SerializedClient {
  id: number;
  name: string;
  projectCount: number;
  activeProjects: number;
  totalSewerFt: number;
  totalStormFt: number;
  totalLateralFt: number;
  totalSubmissions: number;
  lastActivity: string | null;
  projects: ClientProject[];
}

function fmtFt(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

export function ClientList({
  clients,
  isPmPlus,
}: {
  clients: SerializedClient[];
  isPmPlus: boolean;
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<SortOption>("activity");
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState("");
  const [saving, setSaving] = useState(false);

  const resetPage = () => setPage(1);

  const filtered = useMemo(() => {
    let out = clients;
    if (search) {
      const q = search.toLowerCase();
      out = out.filter((c) => c.name.toLowerCase().includes(q));
    }
    const sorted = [...out];
    sorted.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "footage") {
        return (
          b.totalSewerFt +
          b.totalStormFt +
          b.totalLateralFt -
          (a.totalSewerFt + a.totalStormFt + a.totalLateralFt)
        );
      }
      if (sort === "projects") return b.activeProjects - a.activeProjects;
      // activity
      return (b.lastActivity ?? "").localeCompare(a.lastActivity ?? "");
    });
    return sorted;
  }, [clients, search, sort]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const saveRename = async (clientId: number) => {
    const trimmed = editName.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/clients/${clientId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      if (res.ok) {
        setEditingId(null);
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {/* Search + Sort */}
      <div className="bg-white px-4 pt-3 pb-2 sm:pb-3.5 rounded-lg shadow">
        <div className="flex flex-col sm:flex-row gap-2 sm:gap-3">
          <div className="flex-1 sm:max-w-sm relative">
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                resetPage();
              }}
              placeholder="Search clients..."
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
          <label className="flex items-center gap-2 text-sm text-gray-600 shrink-0 sm:ml-auto">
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
      </div>

      {/* Client rows */}
      {visible.length === 0 ? (
        <div className="bg-white rounded-lg shadow py-12 text-center text-sm text-gray-500">
          {search ? "No clients match your search." : "No clients yet."}
        </div>
      ) : (
        <div className="bg-white rounded-lg shadow divide-y divide-gray-100">
          {visible.map((client) => {
            const expanded = expandedId === client.id;
            const editing = editingId === client.id;
            const totalFt = client.totalSewerFt + client.totalStormFt + client.totalLateralFt;

            return (
              <div key={client.id} className="group">
                {/* Row content */}
                <div className="px-4 py-3 sm:px-5">
                  {editing ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveRename(client.id);
                      }}
                      className="flex items-center gap-2"
                    >
                      <input
                        type="text"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        autoFocus
                        className="px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] flex-1 max-w-sm"
                      />
                      <button
                        type="submit"
                        disabled={saving || !editName.trim()}
                        className="p-1.5 text-green-600 hover:bg-green-50 rounded disabled:opacity-50"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="p-1.5 text-gray-400 hover:bg-gray-100 rounded"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-start gap-2">
                      {/* Main clickable area */}
                      <button
                        type="button"
                        onClick={() => setExpandedId(expanded ? null : client.id)}
                        className="flex items-start gap-2 flex-1 min-w-0 text-left"
                      >
                        <ChevronDown
                          className={cn(
                            "w-3.5 h-3.5 text-gray-400 mt-1 shrink-0 transition-transform",
                            !expanded && "-rotate-90",
                          )}
                        />
                        <div className="flex-1 min-w-0">
                          {/* Row 1: Name + last activity */}
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-gray-900 truncate">
                              {client.name}
                            </span>
                            <span className="text-xs text-gray-400 ml-auto shrink-0 hidden sm:inline">
                              {client.lastActivity ?? "No activity"}
                            </span>
                          </div>

                          {/* Row 2: Projects + footage breakdown */}
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 mt-0.5 text-xs">
                            <span className="text-gray-500">
                              {client.activeProjects} active
                              {client.projectCount > client.activeProjects && (
                                <span className="text-gray-400"> / {client.projectCount}</span>
                              )}
                              {" project"}
                              {client.projectCount !== 1 ? "s" : ""}
                            </span>

                            {totalFt > 0 ? (
                              <>
                                <span className="text-gray-700 font-medium tabular-nums">
                                  {fmtFt(totalFt)} ft
                                </span>
                                <span className="hidden sm:flex gap-2 text-xs">
                                  {client.totalSewerFt > 0 && (
                                    <span className="text-emerald-600">
                                      Sewer {fmtFt(client.totalSewerFt)} ft
                                    </span>
                                  )}
                                  {client.totalStormFt > 0 && (
                                    <span className="text-sky-600">
                                      Storm {fmtFt(client.totalStormFt)} ft
                                    </span>
                                  )}
                                  {client.totalLateralFt > 0 && (
                                    <span className="text-[#7a5ba3]">
                                      Lateral {fmtFt(client.totalLateralFt)} ft
                                    </span>
                                  )}
                                </span>
                              </>
                            ) : (
                              <span className="text-gray-300">No footage</span>
                            )}
                          </div>

                          {/* Mobile-only: last activity */}
                          <div className="text-xs text-gray-400 mt-0.5 sm:hidden">
                            {client.lastActivity ?? "No activity"}
                          </div>
                        </div>
                      </button>

                      {/* Rename button (PM+ only, visible on hover) */}
                      {isPmPlus && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(client.id);
                            setEditName(client.name);
                          }}
                          className="p-1.5 text-gray-400 hover:text-[#1e3a5f] rounded hover:bg-gray-100 opacity-0 group-hover:opacity-100 transition-opacity shrink-0 mt-0.5"
                          title="Rename client"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Expanded projects panel */}
                {expanded && !editing && (
                  <div className="bg-gray-50/50 border-t border-gray-100 px-4 sm:px-5 py-3">
                    <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mb-2">
                      Projects ({client.projects.length})
                    </div>
                    {client.projects.length === 0 ? (
                      <p className="text-xs text-gray-400">No projects yet</p>
                    ) : (
                      <div className="space-y-1">
                        {[...client.projects]
                          .sort((a, b) => {
                            if (a.active !== b.active) return a.active ? -1 : 1;
                            return a.name.localeCompare(b.name);
                          })
                          .map((p) => (
                            <Link
                              key={p.id}
                              href={`/projects/${p.id}`}
                              className={cn(
                                "flex items-center justify-between px-3 py-1.5 rounded hover:bg-white transition-colors text-sm",
                                !p.active && "opacity-50",
                              )}
                            >
                              <span className="font-medium text-gray-900">{p.name}</span>
                              {!p.active && (
                                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-gray-200 text-gray-500">
                                  Archived
                                </span>
                              )}
                            </Link>
                          ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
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
