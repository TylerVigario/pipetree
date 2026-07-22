"use client";

import { useMemo, useState } from "react";
import {
  type EventAction,
  EventAction as EventActionEnum,
  EventActionLabel,
  EventActionStyle,
  type EntryType,
  EntryTypeLabel,
} from "@/lib/enum-metadata";
import { describeEventPayload, type AuditLookups } from "@/lib/audit/format-event";
import { PayloadView } from "@/components/audit/payload-view";
import { Filter, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** One row in the per-submission audit timeline. Mirrors
 *  `SubmissionEventRow` from `src/lib/audit/history.ts` with
 *  `recordedAt` pre-formatted by the server (so the client doesn't
 *  take a tz / Intl dependency) and the entry locator label
 *  resolved by the page (via `loadEntryLabels`). */
export interface SubmissionHistoryEvent {
  id: string;
  action: EventAction;
  payload: unknown;
  /** Pre-formatted display string ("May 22, 9:59 AM"). For display
   *  only — locale-formatted, no year, no tz; not safe to parse back
   *  to a Date. Use `recordedAtMs` for any ordering / grouping. */
  recordedAt: string;
  /** Original timestamp as ms since epoch. Stable numeric key the
   *  client uses for cluster ordering. */
  recordedAtMs: number;
  actorInitials: string;
  actorName: string;
  /** Entry context — populated only when the event targets a
   *  SubmissionEntry that still exists (the reader joins through
   *  the live entry row to get `entryType`; deleted entries surface
   *  here as `entry: null` and their `*_deleted` event row carries
   *  the snapshot in its payload instead). `label` may be null
   *  even when `entry` is populated if `loadEntryLabels` couldn't
   *  resolve the typed-child locator (entry-type not in the
   *  handled set, or transient miss). */
  entry: { id: number; entryType: EntryType; label: string | null } | null;
}

interface Props {
  events: SubmissionHistoryEvent[];
  lookups: AuditLookups;
}

type ActionCategory = "lifecycle" | "entries" | "qc" | "attachments";

/** Filter buckets for the category control: `all` plus the four
 *  coarse-grained categories. Short labels, sized for a segmented
 *  control (desktop) / pill (mobile). */
const CATEGORY_FILTER_OPTIONS: { value: "all" | ActionCategory; label: string }[] = [
  { value: "all", label: "All" },
  { value: "lifecycle", label: "Lifecycle" },
  { value: "entries", label: "Entries" },
  { value: "qc", label: "QC" },
  { value: "attachments", label: "Attachments" },
];

/** Map an EventAction onto a coarse-grained filter bucket. Operators
 *  think in categories ("show me the QC stuff") more than per-action;
 *  the filter UI is a single dropdown over these four buckets. */
function categoryOf(action: EventAction): ActionCategory {
  switch (action) {
    case EventActionEnum.submission_created:
    case EventActionEnum.submission_updated:
    case EventActionEnum.submission_submitted:
    case EventActionEnum.submission_locked:
    case EventActionEnum.submission_unlocked:
    case EventActionEnum.submission_archived:
    case EventActionEnum.submission_unarchived:
    case EventActionEnum.submission_entries_reordered:
      return "lifecycle";
    case EventActionEnum.submission_entry_created:
    case EventActionEnum.submission_entry_finalized:
    case EventActionEnum.submission_entry_updated:
    case EventActionEnum.submission_entry_deleted:
      return "entries";
    case EventActionEnum.submission_entry_accepted:
    case EventActionEnum.submission_entry_rejected:
    case EventActionEnum.submission_entry_video_received:
    case EventActionEnum.submission_entry_map_updated:
      return "qc";
    case EventActionEnum.attachment_uploaded:
    case EventActionEnum.attachment_deleted:
      return "attachments";
    default:
      return "lifecycle";
  }
}

/** A timeline cell. Either a single submission-scope event or an
 *  entry-scope cluster of one-or-more events targeting the same
 *  SubmissionEntry. The cluster carries the entry locator (header) +
 *  its newest-first event list. */
type Cell =
  | { kind: "single"; event: SubmissionHistoryEvent; anchorMs: number }
  | {
      kind: "entry";
      entryId: number;
      entryType: EntryType;
      entryLabel: string | null;
      events: SubmissionHistoryEvent[];
      /** ms-since-epoch of the newest event in this cluster — drives
       *  inter-cell sort order so a stale entry-group doesn't float
       *  to the top. */
      anchorMs: number;
      /** Range string for the header ("2:09 PM" or "2:09–2:28 PM"). */
      rangeLabel: string;
    };

/** Group events into the layout: entry-events cluster into one cell
 *  per entry, submission-events stay as their own cells. Cells sort
 *  newest-first by their anchor timestamp (the newest event in the
 *  cell). All ordering uses `recordedAtMs` — never the display-only
 *  `recordedAt` string, which is locale-formatted and lossy. */
function clusterEvents(events: SubmissionHistoryEvent[]): Cell[] {
  const entryClusters = new Map<
    number,
    {
      entryType: EntryType;
      entryLabel: string | null;
      events: SubmissionHistoryEvent[];
    }
  >();
  const submissionCells: Cell[] = [];

  for (const e of events) {
    if (e.entry) {
      const existing = entryClusters.get(e.entry.id);
      if (existing) {
        existing.events.push(e);
      } else {
        entryClusters.set(e.entry.id, {
          entryType: e.entry.entryType,
          entryLabel: e.entry.label,
          events: [e],
        });
      }
    } else {
      submissionCells.push({ kind: "single", event: e, anchorMs: e.recordedAtMs });
    }
  }

  const entryCells: Cell[] = [];
  for (const [entryId, cluster] of entryClusters) {
    // Sort the cluster's events newest-first.
    cluster.events.sort((a, b) => b.recordedAtMs - a.recordedAtMs);
    const newest = cluster.events[0];
    const oldest = cluster.events[cluster.events.length - 1];
    const rangeLabel =
      cluster.events.length === 1
        ? newest.recordedAt
        : `${oldest.recordedAt} – ${newest.recordedAt}`;
    entryCells.push({
      kind: "entry",
      entryId,
      entryType: cluster.entryType,
      entryLabel: cluster.entryLabel,
      events: cluster.events,
      anchorMs: newest.recordedAtMs,
      rangeLabel,
    });
  }

  const all = [...submissionCells, ...entryCells];
  all.sort((a, b) => b.anchorMs - a.anchorMs);
  return all;
}

export function SubmissionHistory({ events, lookups }: Props) {
  // Filter state — local; no URL sync. Same pattern the admin audit
  // page uses for its target-type tabs.
  const [actorFilter, setActorFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<"all" | ActionCategory>("all");

  // Distinct actors derived from the events themselves — no extra
  // fetch needed. Keyed by initials since (initials, name) form the
  // server-resolved actor pair.
  const distinctActors = useMemo(() => {
    const seen = new Map<string, string>();
    for (const e of events) {
      if (!seen.has(e.actorInitials)) seen.set(e.actorInitials, e.actorName);
    }
    return [...seen.entries()].map(([initials, name]) => ({ initials, name }));
  }, [events]);

  const filtered = useMemo(
    () =>
      events.filter((e) => {
        if (actorFilter !== "all" && e.actorInitials !== actorFilter) return false;
        if (categoryFilter !== "all" && categoryOf(e.action) !== categoryFilter) return false;
        return true;
      }),
    [events, actorFilter, categoryFilter],
  );

  const cells = useMemo(() => clusterEvents(filtered), [filtered]);
  const filtersActive = actorFilter !== "all" || categoryFilter !== "all";

  return (
    <div className="space-y-3">
      <FilterChrome
        actors={distinctActors}
        actorFilter={actorFilter}
        onActorChange={setActorFilter}
        categoryFilter={categoryFilter}
        onCategoryChange={setCategoryFilter}
        filtersActive={filtersActive}
        onClear={() => {
          setActorFilter("all");
          setCategoryFilter("all");
        }}
      />
      {cells.length === 0 ? (
        <div className="rounded-lg border border-gray-200 bg-white px-4 py-8 text-center text-sm text-gray-400">
          {events.length === 0 ? "No history yet." : "No events match the current filters."}
        </div>
      ) : (
        <div className="space-y-2">
          {cells.map((cell) =>
            cell.kind === "single" ? (
              <SingleCell key={cell.event.id} event={cell.event} lookups={lookups} />
            ) : (
              <EntryCell key={`entry-${cell.entryId}`} cell={cell} lookups={lookups} />
            ),
          )}
        </div>
      )}
    </div>
  );
}

function FilterChrome({
  actors,
  actorFilter,
  onActorChange,
  categoryFilter,
  onCategoryChange,
  filtersActive,
  onClear,
}: {
  actors: { initials: string; name: string }[];
  actorFilter: string;
  onActorChange: (v: string) => void;
  categoryFilter: "all" | ActionCategory;
  onCategoryChange: (v: "all" | ActionCategory) => void;
  filtersActive: boolean;
  onClear: () => void;
}) {
  // Mirrors the submissions-list filter (`@/components/submissions-filter`):
  // a card that collapses to a `Filters` header with an active-count badge on
  // mobile and shows the controls inline on desktop. Two single-selects, so
  // the controls follow the list's "control fits the data" rule — a segmented
  // control for the fixed Category set, a dropdown for the variable Actor set.
  const [isExpanded, setIsExpanded] = useState(false);
  const activeCount = (categoryFilter !== "all" ? 1 : 0) + (actorFilter !== "all" ? 1 : 0);

  return (
    <div className="bg-white rounded-lg shadow">
      {/* Mobile: collapsed header */}
      <div className="sm:hidden p-3 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setIsExpanded((v) => !v)}
          aria-expanded={isExpanded}
          aria-controls="audit-filter-panel"
          className="flex items-center gap-2 text-sm font-medium text-gray-700"
        >
          <Filter className="w-4 h-4" />
          Filters
          {activeCount > 0 && (
            <span className="px-1.5 py-0.5 text-xs bg-[#1e3a5f] text-white rounded-full">
              {activeCount}
            </span>
          )}
          <ChevronDown className={cn("w-4 h-4 transition-transform", isExpanded && "rotate-180")} />
        </button>
      </div>

      {/* Mobile: expanded panel */}
      <div
        id="audit-filter-panel"
        className={cn("sm:hidden border-t border-gray-200", !isExpanded && "hidden")}
      >
        <div className="p-4 space-y-4">
          <CategoryControl variant="mobile" value={categoryFilter} onChange={onCategoryChange} />
          <ActorControl actors={actors} value={actorFilter} onChange={onActorChange} />
          {filtersActive && (
            <button
              type="button"
              onClick={() => {
                onClear();
                setIsExpanded(false);
              }}
              className="w-full px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 active:bg-gray-100"
            >
              Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Desktop: always visible */}
      <div className="hidden sm:block p-4">
        <div className="flex flex-wrap gap-4 items-end">
          <CategoryControl variant="desktop" value={categoryFilter} onChange={onCategoryChange} />
          <ActorControl actors={actors} value={actorFilter} onChange={onActorChange} />
          {filtersActive && (
            <button
              type="button"
              onClick={onClear}
              className="px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 active:bg-gray-100 transition-colors"
            >
              Clear
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Category: a fixed 5-bucket set — segmented control on desktop (matching
 *  the list's StatusFilter), wrapping touch pills on mobile (5 buckets don't
 *  fit a single segmented row on a phone). */
function CategoryControl({
  variant,
  value,
  onChange,
}: {
  variant: "mobile" | "desktop";
  value: "all" | ActionCategory;
  onChange: (v: "all" | ActionCategory) => void;
}) {
  if (variant === "mobile") {
    return (
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-2">Category</label>
        <div className="flex flex-wrap gap-2">
          {CATEGORY_FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => onChange(opt.value)}
              aria-pressed={value === opt.value}
              className={cn(
                "px-4 py-2.5 text-sm font-medium rounded-full border transition-colors min-h-11",
                value === opt.value
                  ? "bg-[#1e3a5f] border-[#1e3a5f] text-white"
                  : "bg-white border-gray-300 text-gray-700 active:bg-gray-100",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">Category</label>
      <div className="inline-flex border border-gray-300 rounded-md overflow-hidden h-10">
        {CATEGORY_FILTER_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            aria-pressed={value === opt.value}
            className={cn(
              "px-4 text-sm font-medium transition-colors border-r border-gray-300 last:border-r-0",
              value === opt.value
                ? "bg-[#1e3a5f] text-white"
                : "bg-white text-gray-700 hover:bg-gray-50",
            )}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Actor: a variable set, so a dropdown (mirrors the list's operator filter
 *  using a select rather than a custom popover, since this is single-select).
 *  Full-width on mobile, auto on desktop. */
function ActorControl({
  actors,
  value,
  onChange,
}: {
  actors: { initials: string; name: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="w-full sm:w-auto">
      <label className="block text-sm font-medium text-gray-700 mb-1">Actor</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="w-full sm:w-auto h-10 px-3 border border-gray-300 rounded-md bg-white text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
      >
        <option value="all">All actors</option>
        {actors.map((a) => (
          <option key={a.initials} value={a.initials}>
            {a.name}
          </option>
        ))}
      </select>
    </div>
  );
}

function SingleCell({ event, lookups }: { event: SubmissionHistoryEvent; lookups: AuditLookups }) {
  const display = describeEventPayload(event.payload, event.action, lookups);
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <ActionChip action={event.action} />
          <PayloadView display={display} className="mt-2" />
        </div>
        <ActorAndTime
          actorInitials={event.actorInitials}
          actorName={event.actorName}
          recordedAt={event.recordedAt}
        />
      </div>
    </div>
  );
}

function EntryCell({
  cell,
  lookups,
}: {
  cell: Extract<Cell, { kind: "entry" }>;
  lookups: AuditLookups;
}) {
  // Default: expanded for clusters with <=2 events; collapsed for
  // longer threads so the page doesn't drown in detail by default.
  const [open, setOpen] = useState(cell.events.length <= 2);
  const panelId = `entry-cluster-${cell.entryId}`;
  return (
    <div className="rounded-lg border border-gray-200 bg-white overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={panelId}
        className="w-full flex items-center gap-2 px-4 py-2.5 text-left hover:bg-gray-50"
      >
        <span className="text-gray-400 text-xs w-3" aria-hidden="true">
          {open ? "▼" : "▶"}
        </span>
        <span className="text-sm font-medium text-blue-700">{EntryTypeLabel[cell.entryType]}</span>
        {cell.entryLabel && <span className="text-xs text-gray-600">· {cell.entryLabel}</span>}
        <span className="text-xs text-gray-400">
          · {cell.events.length} event{cell.events.length === 1 ? "" : "s"}
        </span>
        <span className="ml-auto text-xs text-gray-500">{cell.rangeLabel}</span>
      </button>
      {open && (
        <div id={panelId} className="border-t border-gray-100 divide-y divide-gray-100">
          {cell.events.map((e) => (
            <EntryEventRow key={e.id} event={e} lookups={lookups} />
          ))}
        </div>
      )}
    </div>
  );
}

function EntryEventRow({
  event,
  lookups,
}: {
  event: SubmissionHistoryEvent;
  lookups: AuditLookups;
}) {
  const display = describeEventPayload(event.payload, event.action, lookups);
  return (
    <div className="px-4 py-2.5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <ActionChip action={event.action} />
          <PayloadView display={display} className="mt-1.5" />
        </div>
        <ActorAndTime
          actorInitials={event.actorInitials}
          actorName={event.actorName}
          recordedAt={event.recordedAt}
        />
      </div>
    </div>
  );
}

function ActionChip({ action }: { action: EventAction }) {
  return (
    <span className={`text-xs px-1.5 py-0.5 rounded font-medium ${EventActionStyle[action]}`}>
      {EventActionLabel[action]}
    </span>
  );
}

function ActorAndTime({
  actorInitials,
  actorName,
  recordedAt,
}: {
  actorInitials: string;
  actorName: string;
  recordedAt: string;
}) {
  return (
    <div className="text-right shrink-0">
      <div className="text-xs text-gray-500">{recordedAt}</div>
      <div className="text-xs text-gray-400">
        <span className="font-mono font-bold">{actorInitials}</span>{" "}
        <span className="hidden sm:inline">{actorName}</span>
      </div>
    </div>
  );
}
