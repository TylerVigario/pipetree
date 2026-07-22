"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { DayPicker, type DateRange as RDPDateRange } from "react-day-picker";
import { format, parse } from "date-fns";
import { Calendar, ChevronDown, Search, X } from "lucide-react";
import "react-day-picker/style.css";
import { cn } from "@/lib/utils";
import { datePickerStyles } from "@/components/submissions-filter/date-range-filter";
import type { AuditActor } from "./audit-client";

type TargetTab = "all" | "entries" | "submissions" | "other";

const TAB_LABELS: Record<TargetTab, string> = {
  all: "All",
  entries: "Entries",
  submissions: "Submissions",
  other: "Other",
};

/** URL-driven filter chrome for the admin audit page. Reads + writes
 *  the page's searchParams; the server component re-renders with the
 *  new filter set when any param changes. Filters are independent —
 *  changing any one resets `page` to 1 (mirrors the submissions list
 *  pagination behavior). */
export function AuditFilters({ actors }: { actors: AuditActor[] }) {
  const router = useRouter();
  const sp = useSearchParams();

  const tab = (sp.get("tab") as TargetTab | null) ?? "all";
  const selectedActorsRaw = sp.get("actors") ?? "";
  const selectedActors = useMemo(
    () => selectedActorsRaw.split(",").filter(Boolean),
    [selectedActorsRaw],
  );
  const fromStr = sp.get("from") ?? "";
  const toStr = sp.get("to") ?? "";
  const q = sp.get("q") ?? "";

  const pushFilters = useCallback(
    (next: Partial<{ tab: TargetTab; actors: string[]; from: string; to: string; q: string }>) => {
      const params = new URLSearchParams();
      const t = next.tab ?? tab;
      const a = next.actors ?? selectedActors;
      const f = next.from ?? fromStr;
      const to = next.to ?? toStr;
      const search = next.q ?? q;
      if (t !== "all") params.set("tab", t);
      if (a.length > 0) params.set("actors", a.join(","));
      if (f) params.set("from", f);
      if (to) params.set("to", to);
      if (search.trim()) params.set("q", search.trim());
      // page intentionally not preserved on filter change — landing on
      // page 5 after narrowing the result set is usually wrong.
      const qs = params.toString();
      router.push(`/admin/audit${qs ? `?${qs}` : ""}`);
    },
    [tab, selectedActors, fromStr, toStr, q, router],
  );

  const toggleActor = (value: string) => {
    const next = selectedActors.includes(value)
      ? selectedActors.filter((a) => a !== value)
      : [...selectedActors, value];
    pushFilters({ actors: next });
  };

  const clearAll = () => router.push("/admin/audit");

  const hasFilters =
    tab !== "all" || selectedActors.length > 0 || fromStr || toStr || q.trim().length > 0;

  return (
    <div className="bg-white rounded-lg shadow p-4 space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <SearchInput key={q} initial={q} onCommit={(value) => pushFilters({ q: value })} />
        <DateRangeInput
          fromStr={fromStr}
          toStr={toStr}
          onCommit={(from, to) => pushFilters({ from, to })}
        />
        {hasFilters && (
          <button
            type="button"
            onClick={clearAll}
            className="px-3 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 transition-colors"
          >
            Clear
          </button>
        )}
      </div>

      <ActorPicker
        actors={actors}
        selected={selectedActors}
        onToggle={toggleActor}
        onClear={() => pushFilters({ actors: [] })}
      />

      <div className="flex gap-2 flex-wrap pt-1">
        {(Object.keys(TAB_LABELS) as TargetTab[]).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => pushFilters({ tab: t })}
            className={cn(
              "px-3 py-1.5 text-sm font-medium rounded-md transition-colors",
              tab === t ? "bg-[#1e3a5f] text-white" : "bg-gray-100 text-gray-600 hover:bg-gray-200",
            )}
          >
            {TAB_LABELS[t]}
          </button>
        ))}
      </div>
    </div>
  );
}

function SearchInput({
  initial,
  onCommit,
}: {
  initial: string;
  onCommit: (value: string) => void;
}) {
  // Local input state so typing isn't blocked by the URL round-trip;
  // commits on Enter / blur. Debounce would push intermediate URL
  // states (the back button gets noisy) and trigger more server
  // round-trips than needed for a "search box, hit enter" flow.
  //
  // Sync to the URL is handled by `key={q}` on this component at the
  // call site — when the URL `q` changes from elsewhere (filter clear,
  // deep-link, back/forward), the input remounts and `initial` becomes
  // the fresh value. This avoids the use-effect-to-sync-state
  // anti-pattern.
  const [value, setValue] = useState(initial);
  return (
    <div className="relative">
      <label className="block text-sm font-medium text-gray-700 mb-1">Search</label>
      <div className="relative">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        <input
          type="text"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onCommit(value);
            } else if (e.key === "Escape") {
              setValue("");
              onCommit("");
            }
          }}
          onBlur={() => {
            if (value !== initial) onCommit(value);
          }}
          placeholder="Search payloads & actors"
          className="pl-8 pr-8 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] w-64"
        />
        {value && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setValue("");
              onCommit("");
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
    </div>
  );
}

function DateRangeInput({
  fromStr,
  toStr,
  onCommit,
}: {
  fromStr: string;
  toStr: string;
  onCommit: (from: string, to: string) => void;
}) {
  const [show, setShow] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const applied = useMemo<RDPDateRange | undefined>(() => {
    const from = fromStr ? parse(fromStr, "yyyy-MM-dd", new Date()) : undefined;
    const to = toStr ? parse(toStr, "yyyy-MM-dd", new Date()) : undefined;
    return from || to ? { from, to } : undefined;
  }, [fromStr, toStr]);
  const [pickerEdit, setPickerEdit] = useState<{ value: RDPDateRange | undefined } | null>(null);
  const current = pickerEdit ? pickerEdit.value : applied;

  const commit = useCallback(() => {
    setShow(false);
    if (!pickerEdit) return;
    const from = pickerEdit.value?.from ? format(pickerEdit.value.from, "yyyy-MM-dd") : "";
    const to = pickerEdit.value?.to ? format(pickerEdit.value.to, "yyyy-MM-dd") : "";
    onCommit(from, to);
    setPickerEdit(null);
  }, [pickerEdit, onCommit]);

  // Effect picks up the latest `commit` closure each render so it
  // sees the current pickerEdit when the user clicks outside.
  useEffect(() => {
    if (!show) return;
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;
      if (containerRef.current && !containerRef.current.contains(target)) commit();
    }
    document.addEventListener("mouseup", handleClickOutside);
    return () => document.removeEventListener("mouseup", handleClickOutside);
  }, [show, commit]);

  const clearRange = () => {
    setPickerEdit(null);
    onCommit("", "");
  };

  const display = useMemo(() => {
    if (!applied?.from && !applied?.to) return "Any date";
    if (applied.from && applied.to)
      return `${format(applied.from, "MMM d")} – ${format(applied.to, "MMM d, yyyy")}`;
    if (applied.from) return `${format(applied.from, "MMM d, yyyy")} –`;
    return "Any date";
  }, [applied]);

  return (
    <div className="relative" ref={containerRef}>
      <label className="block text-sm font-medium text-gray-700 mb-1">Date range</label>
      <button
        type="button"
        onClick={() => setShow((v) => !v)}
        className="px-3 py-2 border border-gray-300 rounded-md bg-white text-left focus:outline-none focus:ring-2 focus:ring-[#1e3a5f] flex items-center justify-between gap-2 min-w-55"
      >
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-gray-400" />
          <span className={!applied?.from ? "text-gray-500" : "text-gray-900"}>{display}</span>
        </div>
        <ChevronDown
          className={cn("w-4 h-4 text-gray-400 transition-transform", show && "rotate-180")}
        />
      </button>
      {show && (
        <div
          className="absolute z-30 mt-1 bg-white border border-gray-300 rounded-lg shadow-lg p-3"
          onMouseUp={(e) => e.stopPropagation()}
        >
          <style>{datePickerStyles}</style>
          <DayPicker
            mode="range"
            selected={current}
            onSelect={(range) => setPickerEdit({ value: range })}
            numberOfMonths={2}
            showOutsideDays
          />
          <div className="flex justify-between items-center pt-3 border-t mt-3">
            <button
              type="button"
              onClick={clearRange}
              className="text-sm text-gray-600 hover:text-gray-900"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={commit}
              className="px-3 py-1.5 text-sm bg-[#1e3a5f] text-white rounded-md hover:bg-[#2d5a8a]"
            >
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ActorPicker({
  actors,
  selected,
  onToggle,
  onClear,
}: {
  actors: AuditActor[];
  selected: string[];
  onToggle: (value: string) => void;
  onClear: () => void;
}) {
  // "system" is a pseudo-actor — it carries `actorSource = system` on
  // the Event row rather than a user id (scheduled CLI jobs,
  // notifications dispatch, automated cleanup). Surface it as a pill
  // alongside real users so filtering "operator JM + system" is one
  // motion.
  const systemSelected = selected.includes("system");
  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <label className="block text-sm font-medium text-gray-700">Actor</label>
        {selected.length > 0 && (
          <button
            type="button"
            onClick={onClear}
            className="text-xs text-blue-600 hover:text-blue-800"
          >
            Clear all
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <ActorPill
          label="System"
          selected={systemSelected}
          onClick={() => onToggle("system")}
          title="Background jobs & system-initiated events"
        />
        {actors.map((a) => {
          const value = String(a.id);
          const isSelected = selected.includes(value);
          return (
            <ActorPill
              key={a.id}
              label={a.initials}
              selected={isSelected}
              onClick={() => onToggle(value)}
              title={a.name}
            />
          );
        })}
      </div>
    </div>
  );
}

function ActorPill({
  label,
  selected,
  onClick,
  title,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        "px-3 py-1.5 text-sm font-medium rounded-full border transition-colors",
        selected
          ? "bg-[#1e3a5f] border-[#1e3a5f] text-white"
          : "bg-white border-gray-300 text-gray-700 hover:bg-gray-50",
      )}
    >
      {label}
    </button>
  );
}
