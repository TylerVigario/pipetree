"use client";

import { useEffect, useState } from "react";
import Link from "next/link";

interface ProjectCardProps {
  id: number;
  name: string;
  clientName: string | null;
  monthFt: number;
  monthSewerFt: number;
  monthStormFt: number;
  monthLateralFt: number;
  submissionCount: number;
  operatorCount: number;
  lastActivityRelative: string | null;
}

// Module-level cache so re-filtering doesn't re-fetch
const completionCache = new Map<number, { completionPct: number; daysRemaining: number | null }>();

function daysBadge(completionPct: number, d: number | null) {
  const base = "text-xs px-2 py-0.5 rounded-full font-medium shrink-0";
  if (completionPct === 100)
    return { className: `${base} bg-green-100 text-green-700`, label: "Done" };
  if (d === null || d === 0)
    return { className: `${base} bg-gray-100 text-gray-600`, label: "\u2014" };
  if (d <= 3) return { className: `${base} bg-amber-100 text-amber-700`, label: `~${d}d` };
  if (d <= 7) return { className: `${base} bg-blue-100 text-blue-700`, label: `~${d}d` };
  return { className: `${base} bg-gray-100 text-gray-600`, label: `~${d}d` };
}

export function ProjectCard({
  id,
  name,
  clientName,
  monthFt,
  monthSewerFt,
  monthStormFt,
  monthLateralFt,
  submissionCount,
  operatorCount,
  lastActivityRelative,
}: ProjectCardProps) {
  const cached = completionCache.get(id) ?? null;
  const [completion, setCompletion] = useState(cached);

  useEffect(() => {
    if (completionCache.has(id)) return;
    let cancelled = false;
    void fetch(`/api/projects/${id}/completion`)
      .then((r) => r.json())
      .then((data: { completionPct: number; daysRemaining: number | null }) => {
        if (cancelled) return;
        completionCache.set(id, data);
        setCompletion(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [id]);

  const completionPct = completion?.completionPct ?? 0;
  const daysRemaining = completion?.daysRemaining ?? null;
  const badge = daysBadge(completionPct, daysRemaining);
  const loaded = completion !== null;

  return (
    <Link
      href={`/projects/${id}`}
      className="bg-white rounded-lg shadow hover:shadow-md transition-shadow p-4 sm:p-5 flex flex-col gap-2.5"
    >
      {/* Header: name + days badge */}
      <div className="flex justify-between items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-gray-900 truncate">{name}</div>
          {clientName && <div className="text-xs text-gray-500 truncate">{clientName}</div>}
        </div>
        {loaded && <span className={badge.className}>{badge.label}</span>}
      </div>

      {/* Completion bar */}
      <div>
        <div className="flex items-center justify-between text-xs text-gray-500 mb-1">
          <span>Completion</span>
          {loaded ? (
            <span className="font-medium text-gray-700">{completionPct}%</span>
          ) : (
            <span className="text-gray-300">...</span>
          )}
        </div>
        <div className="w-full h-1.5 bg-gray-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-blue-600 rounded-full transition-[width] duration-500"
            style={{ width: `${completionPct}%` }}
          />
        </div>
      </div>

      {/* Monthly footage — compact color-coded breakdown */}
      <div className="flex items-baseline gap-2">
        <span className="text-base font-semibold text-gray-900 tabular-nums">
          {monthFt.toLocaleString()} <span className="text-sm font-normal text-gray-400">ft</span>
        </span>
        <span className="text-xs text-gray-400">this mo</span>
      </div>
      {(monthSewerFt > 0 || monthStormFt > 0 || monthLateralFt > 0) && (
        <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-xs -mt-1">
          {monthSewerFt > 0 && (
            <span className="text-emerald-600">
              Sewer {Math.round(monthSewerFt).toLocaleString()} ft
            </span>
          )}
          {monthStormFt > 0 && (
            <span className="text-sky-600">
              Storm {Math.round(monthStormFt).toLocaleString()} ft
            </span>
          )}
          {monthLateralFt > 0 && (
            <span className="text-[#7a5ba3]">
              Lateral {Math.round(monthLateralFt).toLocaleString()} ft
            </span>
          )}
        </div>
      )}

      {/* Footer: submissions, operators, last activity */}
      <div className="flex items-center justify-between text-xs text-gray-500">
        <span>
          {submissionCount} {submissionCount === 1 ? "submission" : "submissions"} · {operatorCount}{" "}
          {operatorCount === 1 ? "operator" : "operators"}
        </span>
        <span>{lastActivityRelative ?? "No activity"}</span>
      </div>
    </Link>
  );
}
