"use client";

import { useState, useMemo } from "react";
import { useUrlString, useUrlEnum, useUrlPage } from "./use-url-filter-state";
import { AccessPointType, PipeSystem } from "@/lib/enum-metadata";
import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatAccessPointById } from "@/lib/access-points/access-points";
import { StatusDot, MainlineEntries, PhotoStrip, type PipeTreeAttachment } from "./pipe-tree-view";
import type {
  MainlineSegmentStatus,
  MainlineSegmentDiagnosticKind,
} from "@/lib/infrastructure/pipe-tree";
import type { ActionItem } from "@/lib/infrastructure/action-items/types";
import {
  MAINLINE_SEGMENT_KIND_TO_GROUP,
  DIAGNOSTIC_GROUP_LABEL,
  DIAGNOSTIC_GROUP_ORDER,
  type DiagnosticGroup,
} from "@/lib/addresses/diagnostic-labels";

// =============================================================================
// Types
// =============================================================================

interface SerializedMainlineJetting {
  id: number;
  submissionId: number;
  fromType: AccessPointType | null;
  fromId: string;
  toType: AccessPointType | null;
  toId: string;
  date: string; // ISO
  operator: string;
  reason: string | null;
  resolved: boolean;
  attachments: PipeTreeAttachment[];
}

interface MainlineTabProps {
  segments: MainlineSegmentStatus[];
  /** Synthesis-layer output keyed by segment key. Drives row chips.
   *  Spec: docs/pipe-tree/action-items.md. */
  actionItemsBySegmentKey: Record<string, ActionItem[]>;
  jettingRequests: SerializedMainlineJetting[];
  isPmPlus: boolean;
}

/**
 * Filter values — kind-group filters (one per non-empty PM-action-equivalence
 * group), plus a `sidecar_jetting` filter for the open-jetting sidecar
 * action and the bookend `all` / `clear` values. See
 * `docs/pipe-tree/project-detail-page.md` "Filter chips are kind groups".
 */
type FilterValue = DiagnosticGroup | "sidecar_jetting" | "all" | "clear";
type Sort = "issues" | "alpha" | "distance" | "recent";

interface SegmentRow {
  segment: MainlineSegmentStatus;
  /** Pre-normalized key matching pipe-tree's segment key (for action lookup) */
  key: string;
  jettingActions: SerializedMainlineJetting[];
  /** Cached set of diagnostic groups present on the segment — for filter
   *  lookups + chip rendering. Empty = no diagnostics. */
  groups: Set<DiagnosticGroup>;
}

// =============================================================================
// Constants
// =============================================================================

const PAGE_SIZE = 50;

const FILTER_VALUES: { value: FilterValue; label: string }[] = [
  { value: "all", label: "All" },
  { value: "clear", label: "No issues" },
  { value: "reach_failure", label: "Reach failure" },
  { value: "continuation_issue", label: "Continuation issue" },
  { value: "not_inspected", label: "Not inspected" },
  { value: "pending_review", label: "Pending review" },
  { value: "sidecar_jetting", label: "Needs jetting" },
];

const SORT_OPTIONS: { value: Sort; label: string }[] = [
  { value: "issues", label: "Most issues first" },
  { value: "alpha", label: "Access point" },
  { value: "distance", label: "Distance (longest)" },
  { value: "recent", label: "Recent activity" },
];

// =============================================================================
// Helpers
// =============================================================================

function jettingKey(req: SerializedMainlineJetting): string {
  // Must match the shape produced by normalizeSegmentKey() in
  // src/lib/infrastructure/pipe-tree/helpers.ts — that function builds
  // its keys from `AccessPointType` enum strings, so we do the same here.
  const a = `${req.fromType ?? ""}:${req.fromId}`;
  const b = `${req.toType ?? ""}:${req.toId}`;
  return a <= b ? `${a}→${b}` : `${b}→${a}`;
}

/**
 * Set of PM-action-equivalence groups present on a segment, derived
 * from its diagnostic kinds. Used for the `groups` cache on each row
 * (filter lookups + chip rendering source-of-truth).
 */
function groupsForSegment(segment: MainlineSegmentStatus): Set<DiagnosticGroup> {
  const groups = new Set<DiagnosticGroup>();
  for (const k of Object.keys(segment.diagnosticCounts) as MainlineSegmentDiagnosticKind[]) {
    if ((segment.diagnosticCounts[k] ?? 0) > 0) {
      groups.add(MAINLINE_SEGMENT_KIND_TO_GROUP[k]);
    }
  }
  return groups;
}

function lastActivityMs(row: SegmentRow): number {
  let max = 0;
  for (const e of row.segment.entries) {
    const t = new Date(e.date).getTime();
    if (t > max) max = t;
  }
  for (const j of row.jettingActions) {
    const t = new Date(j.date).getTime();
    if (t > max) max = t;
  }
  return max;
}

function segmentLabel(seg: MainlineSegmentStatus): string {
  return `${formatAccessPointById(seg.fromType, seg.fromId)} → ${formatAccessPointById(seg.toType, seg.toId)}`;
}

// =============================================================================
// Main component
// =============================================================================

export function MainlineTab({
  segments,
  actionItemsBySegmentKey,
  jettingRequests,
  isPmPlus,
}: MainlineTabProps) {
  // Search / filter / sort / page are URL-backed (survive refresh + shareable);
  // row expansion stays ephemeral.
  const [search, setSearch] = useUrlString("q");
  const [filter, setFilter] = useUrlEnum<FilterValue>(
    "filter",
    FILTER_VALUES.map((f) => f.value),
    "all",
  );
  const [sort, setSort] = useUrlEnum<Sort>(
    "sort",
    SORT_OPTIONS.map((o) => o.value),
    "issues",
  );
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [page, setPage] = useUrlPage();

  // Build the action lookup map once
  const actionMap = useMemo(() => {
    const map = new Map<string, SerializedMainlineJetting[]>();
    for (const j of jettingRequests) {
      const key = jettingKey(j);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(j);
    }
    return map;
  }, [jettingRequests]);

  // Build enriched rows — cache the segment's diagnostic-group set so
  // filter + chip rendering iterate it once.
  const rows = useMemo<SegmentRow[]>(
    () =>
      segments.map((seg) => {
        const jettingActions = actionMap.get(seg.key) ?? [];
        return {
          segment: seg,
          key: seg.key,
          jettingActions,
          groups: groupsForSegment(seg),
        };
      }),
    [segments, actionMap],
  );

  // Stats — clear count + per-group address counts + sidecar count.
  // A segment contributes 1 per group regardless of how many distinct
  // kinds within that group it carries.
  const stats = useMemo(() => {
    const groupCounts = new Map<DiagnosticGroup, number>();
    let clear = 0;
    let openJetting = 0;
    for (const r of rows) {
      const hasOpenJetting = r.jettingActions.some((j) => !j.resolved);
      if (hasOpenJetting) openJetting++;
      if (r.groups.size === 0 && !hasOpenJetting) clear++;
      for (const g of r.groups) {
        groupCounts.set(g, (groupCounts.get(g) ?? 0) + 1);
      }
    }
    return { total: rows.length, clear, openJetting, groupCounts };
  }, [rows]);

  // Filter + sort — filter by group, sidecar, all, or clear.
  const filtered = useMemo(() => {
    let out = rows;
    if (search) {
      const q = search.toLowerCase();
      out = out.filter((r) => segmentLabel(r.segment).toLowerCase().includes(q));
    }
    if (filter === "clear") {
      out = out.filter((r) => r.groups.size === 0 && !r.jettingActions.some((j) => !j.resolved));
    } else if (filter === "sidecar_jetting") {
      out = out.filter((r) => r.jettingActions.some((j) => !j.resolved));
    } else if (filter !== "all") {
      out = out.filter((r) => r.groups.has(filter));
    }

    const sorted = [...out];
    sorted.sort((a, b) => {
      if (sort === "alpha") {
        return segmentLabel(a.segment).localeCompare(segmentLabel(b.segment), undefined, {
          numeric: true,
        });
      }
      if (sort === "distance") return b.segment.distance - a.segment.distance;
      if (sort === "recent") return lastActivityMs(b) - lastActivityMs(a);
      // issues (default): most groups first, tiebreak alpha
      const diff = b.groups.size - a.groups.size;
      if (diff !== 0) return diff;
      return segmentLabel(a.segment).localeCompare(segmentLabel(b.segment), undefined, {
        numeric: true,
      });
    });
    return sorted;
  }, [rows, search, filter, sort]);

  const dense = filtered.length > PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = dense
    ? filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
    : filtered;

  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const groupRollupEntries: Array<[DiagnosticGroup, number]> = DIAGNOSTIC_GROUP_ORDER.map(
    (g) => [g, stats.groupCounts.get(g) ?? 0] as [DiagnosticGroup, number],
  ).filter(([, n]) => n > 0);
  const needsAction = rows.length - stats.clear;
  const clearPct = stats.total > 0 ? Math.round((stats.clear / stats.total) * 100) : 0;

  return (
    <div className="space-y-3">
      {/* ---- Card 1: Compact header — progress + problem rollup ---- */}
      <div className="bg-white rounded-lg shadow p-4 space-y-3">
        <div className="flex items-baseline justify-between gap-3 flex-wrap">
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-gray-900">
              {stats.clear}
              <span className="text-gray-400 font-medium">/{stats.total}</span>
            </span>
            <span className="text-sm text-gray-600">segments clear</span>
            <span
              className={cn(
                "text-sm font-semibold ml-1",
                clearPct >= 80
                  ? "text-green-600"
                  : clearPct >= 50
                    ? "text-amber-600"
                    : "text-gray-500",
              )}
            >
              {clearPct}%
            </span>
          </div>
          {needsAction > 0 && (
            <span className="text-xs text-gray-500">
              {needsAction} need{needsAction === 1 ? "s" : ""} attention
            </span>
          )}
        </div>
        <div className="h-1.5 w-full rounded-full bg-gray-100 overflow-hidden">
          <div
            className={cn(
              "h-full transition-all",
              clearPct >= 80 ? "bg-green-500" : clearPct >= 50 ? "bg-amber-500" : "bg-gray-400",
            )}
            style={{ width: `${clearPct}%` }}
          />
        </div>
        {/* Diagnostic-group rollup — same six-group taxonomy as the
         *  row chips. */}
        {groupRollupEntries.length > 0 && (
          <div className="text-xs text-gray-500 flex flex-wrap gap-x-3 gap-y-1">
            {groupRollupEntries.map(([group, n]) => (
              <span key={group}>
                <span className="font-semibold text-gray-700">{n}</span>{" "}
                {DIAGNOSTIC_GROUP_LABEL[group]}
              </span>
            ))}
          </div>
        )}
        {/* Sidecar rollup — separate line so it doesn't conflate with
         *  pipe-tree topology errors. */}
        {stats.openJetting > 0 && (
          <div className="text-xs text-gray-500 flex flex-wrap gap-x-3 gap-y-1">
            <span>
              <span className="font-semibold text-blue-700">{stats.openJetting}</span> need jetting
            </span>
          </div>
        )}
      </div>

      {/* ---- Card 2: Search + filters ---- */}
      <div className="bg-white rounded-lg shadow px-4 pt-3 pb-2 sm:pb-3.5 space-y-2 sm:space-y-3">
        <div className="flex items-center gap-3">
          <div className="flex-1 sm:max-w-md">
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search access point..."
              className="w-full px-3 py-1.5 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
            />
          </div>
          <label className="hidden sm:flex items-center gap-2 text-sm text-gray-600 ml-auto shrink-0">
            Sort:
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as Sort)}
              className="px-2 py-1 text-sm border border-gray-300 rounded-md"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Mobile: collapsible filter toggle */}
        <div className="flex items-center justify-between gap-3 sm:hidden">
          <button
            type="button"
            onClick={() => setMobileFiltersOpen((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
          >
            <ChevronDown
              className={cn("w-3.5 h-3.5 transition-transform", !mobileFiltersOpen && "-rotate-90")}
            />
            Filters
            {filter !== "all" && (
              <span className="text-[10px] font-semibold text-[#1e3a5f] bg-blue-50 px-1.5 py-0.5 rounded-full">
                {FILTER_VALUES.find((f) => f.value === filter)?.label}
              </span>
            )}
          </button>
          <label className="flex items-center gap-1.5 text-xs text-gray-600">
            Sort:
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as Sort)}
              className="px-2 py-1 text-xs border border-gray-300 rounded-md"
            >
              {SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {/* Filter chips + sort — always visible on sm+, toggled on mobile */}
        <div
          className={cn(
            "sm:flex sm:flex-wrap sm:items-center sm:gap-3",
            mobileFiltersOpen ? "flex flex-wrap items-center gap-3" : "hidden",
          )}
        >
          <div className="flex gap-1.5 flex-wrap">
            {FILTER_VALUES.map((opt) => (
              <button
                key={opt.value}
                onClick={() => {
                  setFilter(opt.value);
                  setPage(1);
                }}
                className={cn(
                  "text-xs font-medium px-2.5 py-1 rounded-full border transition-colors",
                  filter === opt.value
                    ? "bg-[#1e3a5f] text-white border-[#1e3a5f]"
                    : "bg-white text-gray-600 border-gray-300 hover:bg-gray-50",
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* List */}
      {rows.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-8 text-center text-sm text-gray-500">
          No mainline inspections recorded yet.
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-8 text-center text-sm text-gray-500">
          No segments match the current filters.
        </div>
      ) : (
        <div className="bg-white rounded-lg shadow overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 text-sm font-semibold text-gray-700">
            Mainline ({filtered.length}
            {filtered.length !== rows.length ? ` of ${rows.length}` : ""} segments)
          </div>
          <div className="divide-y divide-gray-100">
            {visible.map((row) => (
              <SegmentRowView
                key={row.key}
                row={row}
                actionItems={actionItemsBySegmentKey[row.key] ?? []}
                expanded={expandedKey === row.key}
                onToggle={() => setExpandedKey((prev) => (prev === row.key ? null : row.key))}
                isPmPlus={isPmPlus}
              />
            ))}
          </div>
        </div>
      )}

      {dense && totalPages > 1 && (
        <div className="flex items-center justify-between text-sm text-gray-500 px-2">
          <div>
            Page {safePage} of {totalPages}
          </div>
          <div className="flex gap-2">
            <button
              disabled={safePage === 1}
              onClick={() => setPage(safePage - 1)}
              className="px-3 py-1 rounded border border-gray-300 disabled:opacity-50"
            >
              Previous
            </button>
            <button
              disabled={safePage === totalPages}
              onClick={() => setPage(safePage + 1)}
              className="px-3 py-1 rounded border border-gray-300 disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// =============================================================================
// Sub-components
// =============================================================================

function SegmentRowView({
  row,
  actionItems,
  expanded,
  onToggle,
  isPmPlus,
}: {
  row: SegmentRow;
  actionItems: ActionItem[];
  expanded: boolean;
  onToggle: () => void;
  isPmPlus: boolean;
}) {
  const { segment } = row;

  return (
    <div>
      <button
        onClick={onToggle}
        className="w-full text-left px-4 py-3 flex items-start gap-3 hover:bg-gray-50 transition-colors"
      >
        <ChevronDown
          className={cn(
            "w-3.5 h-3.5 shrink-0 text-gray-400 mt-1 transition-transform",
            !expanded && "-rotate-90",
          )}
        />
        <StatusDot status={segment.status} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium text-gray-900">{segmentLabel(segment)}</span>
          </div>
          <div className="text-xs text-gray-500 flex items-center gap-2 mt-1 flex-wrap">
            <span className="text-gray-400">{segment.distance.toLocaleString()} ft</span>
            <span
              className={cn(
                "text-xs",
                segment.pipeSystem === PipeSystem.storm ? "text-sky-600" : "text-emerald-600",
              )}
            >
              {segment.pipeSystem === PipeSystem.storm ? "Storm" : "Sewer"}
            </span>
            {segment.taps.length > 0 && (
              <span className="text-gray-400">{segment.taps.length} taps</span>
            )}
          </div>
          <ActionItemChips items={actionItems} />
          <SidecarChips actions={row.jettingActions} />
        </div>
      </button>

      {expanded && (
        <div className="border-t border-gray-100 bg-gray-50/50 px-4 py-3 space-y-3">
          <MainlineEntries entries={segment.entries} isPmPlus={isPmPlus} />
          {row.jettingActions.length > 0 && <JettingPanel actions={row.jettingActions} />}
        </div>
      )}
    </div>
  );
}

/**
 * Diagnostic group chips on the row. Collapses the four
 * MainlineSegmentDiagnosticKind values into the PM-action-equivalence
 * groups (max 4 chips for mainline). Tooltip enumerates the underlying
 * kinds. See `docs/pipe-tree/project-detail-page.md` "Diagnostic chip
 * collapse".
 */
/**
 * PM action item chips on the row. Each chip = one synthesis-layer
 * ActionItem. Severity drives the leading-dot color. Tooltip shows the
 * item title + underlying diagnostic kinds for traceability. Spec:
 * `docs/pipe-tree/action-items.md`.
 */
function ActionItemChips({ items }: { items: ActionItem[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1.5">
      {items.map((item) => {
        const severityClass =
          item.severity === "blocker" || item.severity === "error"
            ? "bg-red-500"
            : item.severity === "warning"
              ? "bg-amber-500"
              : "bg-blue-500";
        const chipClass =
          item.severity === "blocker"
            ? "bg-red-50 text-red-800 border-red-200"
            : "bg-gray-50 text-gray-700 border-gray-200";
        const tooltip = [
          item.title,
          ...(item.derivedFrom.length > 0
            ? ["", "Derived from:", ...item.derivedFrom.map((d) => `  ${d.diagnosticKind}`)]
            : []),
        ].join("\n");
        return (
          <span
            key={item.id}
            title={tooltip}
            className={cn(
              "inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded border",
              chipClass,
            )}
          >
            <span className={cn("w-1.5 h-1.5 rounded-full", severityClass)} aria-hidden />
            {item.title}
          </span>
        );
      })}
    </div>
  );
}

/**
 * Sidecar action chips on the row — open jetting requests with photo
 * counts. Separate strip from diagnostic chips per spec ("sidecar
 * actions are not pipe-tree topology errors").
 */
function SidecarChips({ actions }: { actions: SerializedMainlineJetting[] }) {
  const open = actions.filter((j) => !j.resolved);
  if (open.length === 0) return null;
  const photoCount = open.reduce((sum, j) => sum + j.attachments.length, 0);
  return (
    <div className="mt-1 flex flex-wrap gap-1.5">
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-blue-50 text-blue-800 border-blue-200">
        Needs jetting
        {open.length > 1 && <span className="text-[9px] opacity-75">x{open.length}</span>}
        {photoCount > 0 && (
          <span
            className="text-[9px] font-normal opacity-75"
            title={`${photoCount} photo${photoCount === 1 ? "" : "s"} attached`}
          >
            {photoCount} photo{photoCount === 1 ? "" : "s"}
          </span>
        )}
      </span>
    </div>
  );
}

function JettingPanel({ actions }: { actions: SerializedMainlineJetting[] }) {
  return (
    <div className="bg-white rounded border border-gray-200 p-3 space-y-1.5">
      <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide">
        Jetting requests
      </div>
      {actions.map((item) => {
        // item.date is a work date — a calendar day at UTC midnight; format in
        // UTC so it isn't shifted to the prior day.
        const date = new Date(item.date).toLocaleDateString("en-US", {
          timeZone: "UTC",
          month: "short",
          day: "numeric",
        });
        return (
          <Link
            key={item.id}
            href={`/submissions/${item.submissionId}`}
            className={cn(
              "block text-xs px-2 py-1.5 rounded transition-colors",
              item.resolved
                ? "bg-green-50/50 hover:bg-green-50"
                : "bg-amber-50/50 hover:bg-amber-50",
            )}
          >
            <div className="flex items-center gap-1.5 flex-wrap">
              <span
                className={cn(
                  "text-[9px] font-semibold uppercase px-1 py-0.5 rounded",
                  item.resolved ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700",
                )}
              >
                {item.resolved ? "Jetted" : "Open"}
              </span>
              <span className="text-[10px] text-gray-400">
                {date} {"\u00B7"} {item.operator}
              </span>
              <span className="text-[10px] text-blue-600 ml-auto">View source ›</span>
            </div>
            {item.reason && <div className="text-gray-700 mt-0.5">{item.reason}</div>}
            {item.attachments.length > 0 && (
              <div className="mt-1.5" onClick={(e) => e.stopPropagation()}>
                <PhotoStrip attachments={item.attachments} />
              </div>
            )}
          </Link>
        );
      })}
    </div>
  );
}
