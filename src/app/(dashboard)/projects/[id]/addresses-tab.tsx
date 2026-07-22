"use client";

import { useState, useMemo } from "react";
import { useUrlString, useUrlEnum, useUrlPage } from "./use-url-filter-state";
import Link from "next/link";
import { ChevronDown, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { LateralDetail, BranchDetail, PhotoStrip, type PipeTreeAttachment } from "./pipe-tree-view";
import type {
  LateralStatus,
  BranchStatus,
  AddressStatus,
  AddressDiagnosticKind,
  PropertyRef,
} from "@/lib/infrastructure/pipe-tree";
import { CompletionMap } from "./completion-map";
import { Modal } from "@/components/ui/modal";
import { deriveVerdict, isAddressDone, VERDICT_STYLES } from "@/lib/addresses/verdict";
import { TapObligationLevel } from "@/lib/enum-metadata";
import {
  ADDRESS_KIND_TO_GROUP,
  DIAGNOSTIC_GROUP_LABEL,
  DIAGNOSTIC_GROUP_ORDER,
  OWNERSHIP_LABEL,
  type DiagnosticGroup,
} from "@/lib/addresses/diagnostic-labels";
import type { ActionItem } from "@/lib/infrastructure/action-items/types";

// =============================================================================
// Types
// =============================================================================

interface SerializedAction {
  id: number;
  submissionId: number;
  type: "cleanout_request" | "jetting_request" | "note";
  date: string;
  operator: string;
  reason: string | null;
  notes: string | null;
  resolved: boolean;
  resolvedBy: {
    date: string;
    operator: string;
    source: "install" | "jetting" | "inspection";
  } | null;
  lateralId: string | null;
  branchId: string | null;
  attachments: PipeTreeAttachment[];
}

interface SerializedActionBundle {
  cleanoutRequests: SerializedAction[];
  jettingRequests: SerializedAction[];
  customerAccess: {
    attempts: number;
    qualifyingEscalation: boolean;
    lastAttempt: string | null;
  };
  notes: SerializedAction[];
  openCount: number;
  totalCount: number;
}

interface AddressesTabProps {
  projectId: number;
  /** Full server-authoritative address shape — the single source of
   *  truth. The tab does NOT re-derive which lateral/branch belongs
   *  where; it iterates `addr.laterals[]` and `addr.branches[]`
   *  directly. See docs/pipe-tree/project-detail-page.md. */
  addresses: AddressStatus[];
  /** Synthesis-layer output: PM action items per address. Drives the
   *  row chips, header rollup, and (eventually) the filter taxonomy.
   *  Spec: docs/pipe-tree/action-items.md. */
  actionItemsByPropertyId: Record<number, ActionItem[]>;
  actionsByAddress: Record<number, SerializedActionBundle>;
  isPmPlus: boolean;
  mapCenter?: { lat: number; lng: number };
  mapLaterals?: LateralStatus[];
}

// =============================================================================
// Filter group taxonomy — diagnostic kind groups, NOT the legacy
// ActionTag taxonomy. Per docs/pipe-tree/project-detail-page.md.
// =============================================================================

type FilterValue =
  | "all"
  | "done"
  | "pending_review"
  | "reinspection_needed"
  | "unlinked"
  | "conflicting"
  | "foundation_not_reached"
  | "sidecar_cleanout"
  | "sidecar_jetting"
  | "sidecar_access";

const FILTER_GROUPS: { value: FilterValue; label: string }[] = [
  { value: "all", label: "All" },
  { value: "done", label: "Done" },
  { value: "pending_review", label: "Pending review" },
  { value: "reinspection_needed", label: "Reinspection needed" },
  { value: "unlinked", label: "Unlinked" },
  { value: "conflicting", label: "Conflicting declarations" },
  { value: "foundation_not_reached", label: "Foundation not reached" },
  { value: "sidecar_cleanout", label: "Needs cleanout" },
  { value: "sidecar_jetting", label: "Needs jetting" },
  { value: "sidecar_access", label: "Access escalation" },
];

const UNLINKED_KINDS: AddressDiagnosticKind[] = [
  "lateral_unlinked",
  "branch_unlinked_direct",
  "branch_unlinked_transitive",
  "branch_unlinked_rootless_chain",
];

const CONFLICTING_KINDS: AddressDiagnosticKind[] = [
  "lateral_conflicting_declarations",
  "branch_conflicting_declarations",
];

const FOUNDATION_KINDS: AddressDiagnosticKind[] = ["building_foundation_not_reached"];

type Sort = "actions" | "alpha" | "laterals" | "recent";

const SORT_OPTIONS: { value: Sort; label: string }[] = [
  { value: "actions", label: "Most issues first" },
  { value: "alpha", label: "A-Z" },
  { value: "laterals", label: "Most laterals" },
  { value: "recent", label: "Recent activity" },
];

const VERDICT_SORT_PRIORITY: Record<string, number> = {
  blocked: 0,
  attention: 1,
  pending: 2,
  done: 3,
};

const PAGE_SIZE = 50;

// =============================================================================
// Address-level predicates — drive both filter chips and the rollup.
// =============================================================================

function hasResolverPm(addr: AddressStatus): boolean {
  return addr.diagnostics.some((d) => d.resolver === "pm");
}

function hasResolverOperator(addr: AddressStatus): boolean {
  return addr.diagnostics.some((d) => d.resolver === "operator");
}

function hasAnyKind(addr: AddressStatus, kinds: readonly AddressDiagnosticKind[]): boolean {
  return kinds.some((k) => (addr.diagnosticCounts[k] ?? 0) > 0);
}

function openCleanoutCount(actions: SerializedActionBundle | null): number {
  if (!actions) return 0;
  return actions.cleanoutRequests.filter((r) => !r.resolved).length;
}

function openJettingCount(actions: SerializedActionBundle | null): number {
  if (!actions) return 0;
  return actions.jettingRequests.filter((r) => !r.resolved).length;
}

function hasAccessEscalation(actions: SerializedActionBundle | null): boolean {
  return !!actions?.customerAccess.qualifyingEscalation;
}

function matchesFilter(
  addr: AddressStatus,
  actions: SerializedActionBundle | null,
  filter: FilterValue,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "done":
      return isAddressDone(addr) && addr.diagnostics.length === 0;
    case "pending_review":
      return hasResolverPm(addr);
    case "reinspection_needed":
      return hasResolverOperator(addr);
    case "unlinked":
      return hasAnyKind(addr, UNLINKED_KINDS);
    case "conflicting":
      return hasAnyKind(addr, CONFLICTING_KINDS);
    case "foundation_not_reached":
      return hasAnyKind(addr, FOUNDATION_KINDS);
    case "sidecar_cleanout":
      return openCleanoutCount(actions) > 0;
    case "sidecar_jetting":
      return openJettingCount(actions) > 0;
    case "sidecar_access":
      return hasAccessEscalation(actions);
  }
}

// =============================================================================
// Pending request hint — shown beneath an attention/pending verdict to
// surface the open cleanout/jetting that explains the failure.
// =============================================================================

function derivePendingRequestHint(actions: SerializedActionBundle | null): string | null {
  if (!actions) return null;
  const openCleanouts = actions.cleanoutRequests
    .filter((r) => !r.resolved)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  if (openCleanouts.length > 0) {
    const r = openCleanouts[0];
    const suffix = openCleanouts.length > 1 ? ` (${openCleanouts.length}×)` : "";
    return `Cleanout requested ${formatShortDate(r.date)} · ${r.operator}${suffix}`;
  }
  const openJettings = actions.jettingRequests
    .filter((r) => !r.resolved)
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
  if (openJettings.length > 0) {
    const r = openJettings[0];
    const suffix = openJettings.length > 1 ? ` (${openJettings.length}×)` : "";
    return `Jetting requested ${formatShortDate(r.date)} · ${r.operator}${suffix}`;
  }
  return null;
}

function lastActivityMs(actions: SerializedActionBundle | null): number {
  if (!actions) return 0;
  let max = 0;
  for (const list of [actions.cleanoutRequests, actions.jettingRequests, actions.notes]) {
    for (const a of list) {
      const t = new Date(a.date).getTime();
      if (t > max) max = t;
    }
  }
  return max;
}

// =============================================================================
// Branch ownership — read directly off `branch.declaringTaps[].parentPropertyId`.
// "local" = at least one declaring tap roots here; "inbound" = every
// declaring tap roots elsewhere. Outbound branches don't appear in
// addr.branches[] — they live on the destination address.
// =============================================================================

type BranchOwnership = "local" | "inbound";

function classifyBranchOwnership(branch: BranchStatus, addressPropertyId: number): BranchOwnership {
  if (branch.declaringTaps.length === 0) {
    // Direct unlinked — by convention surfaces under its destination
    // address (which is this row). Treat as local for badge purposes;
    // the diagnostic chip already conveys the unlinked state.
    return "local";
  }
  const anyLocal = branch.declaringTaps.some((t) => t.parentPropertyId === addressPropertyId);
  return anyLocal ? "local" : "inbound";
}

/** Pick the first inbound declaring tap whose parent property we can
 *  resolve, for the "← 102 Example Ln" cross-address hint. */
function inboundParentLabel(
  branch: BranchStatus,
  propertiesById: Map<number, PropertyRef>,
  selfPropertyId: number,
): string | null {
  for (const tap of branch.declaringTaps) {
    if (tap.parentPropertyId === selfPropertyId) continue;
    const parent = propertiesById.get(tap.parentPropertyId);
    if (parent) return `${parent.houseNumber} ${parent.streetName}`;
  }
  return null;
}

// =============================================================================
// Main component
// =============================================================================

export function AddressesTab({
  projectId,
  addresses,
  actionItemsByPropertyId,
  actionsByAddress,
  isPmPlus,
  mapCenter,
  mapLaterals,
}: AddressesTabProps) {
  // Search / filter / sort / page are URL-backed so they survive a refresh
  // and are shareable; row expansion + map toggle stay ephemeral (useState).
  const [search, setSearch] = useUrlString("q");
  const [filter, setFilter] = useUrlEnum<FilterValue>(
    "filter",
    FILTER_GROUPS.map((g) => g.value),
    "all",
  );
  const [sort, setSort] = useUrlEnum<Sort>(
    "sort",
    SORT_OPTIONS.map((o) => o.value),
    "actions",
  );
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [page, setPage] = useUrlPage();
  const [showMap, setShowMap] = useState(false);
  // Mobile-only collapse state for the filter chip row. Desktop
  // (sm breakpoint and above) always shows the chips.
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // PropertyRef lookup so inbound branches can render their parent
  // address ("← 102 Example Ln") without a second server round-trip.
  const propertiesById = useMemo(() => {
    const map = new Map<number, PropertyRef>();
    for (const a of addresses) map.set(a.property.id, a.property);
    return map;
  }, [addresses]);

  // Diagnostic-group rollup: count addresses (not diagnostics) per
  // PM-action-equivalence group. An address contributes 1 per group
  // regardless of how many distinct kinds within that group it carries
  // — the line says "5 addresses have a Reach failure."
  const groupRollup = useMemo(() => {
    const counts = new Map<DiagnosticGroup, number>();
    for (const addr of addresses) {
      const seen = new Set<DiagnosticGroup>();
      for (const k of Object.keys(addr.diagnosticCounts) as AddressDiagnosticKind[]) {
        if ((addr.diagnosticCounts[k] ?? 0) > 0) {
          seen.add(ADDRESS_KIND_TO_GROUP[k]);
        }
      }
      for (const g of seen) counts.set(g, (counts.get(g) ?? 0) + 1);
    }
    return counts;
  }, [addresses]);

  // Sidecar rollup — separate from diagnostic kinds per spec.
  const sidecarRollup = useMemo(() => {
    let cleanout = 0;
    let jetting = 0;
    let escalation = 0;
    for (const addr of addresses) {
      const a = actionsByAddress[addr.property.id] ?? null;
      if (openCleanoutCount(a) > 0) cleanout++;
      if (openJettingCount(a) > 0) jetting++;
      if (hasAccessEscalation(a)) escalation++;
    }
    return { cleanout, jetting, escalation };
  }, [addresses, actionsByAddress]);

  // Done count — NR addresses excluded from denominator entirely.
  const completionStats = useMemo(() => {
    let required = 0;
    let done = 0;
    for (const addr of addresses) {
      if (addr.obligationLevel === TapObligationLevel.nr) continue;
      required++;
      if (isAddressDone(addr)) done++;
    }
    const donePct = required > 0 ? Math.round((done / required) * 100) : 0;
    return { required, done, donePct };
  }, [addresses]);

  // Filter-chip counts. Kept stable across filter changes — count
  // against the unfiltered set, not the currently-displayed subset.
  const chipCounts = useMemo(() => {
    const counts = {} as Record<FilterValue, number>;
    for (const g of FILTER_GROUPS) counts[g.value] = 0;
    for (const addr of addresses) {
      const actions = actionsByAddress[addr.property.id] ?? null;
      for (const g of FILTER_GROUPS) {
        if (matchesFilter(addr, actions, g.value)) counts[g.value]++;
      }
    }
    return counts;
  }, [addresses, actionsByAddress]);

  // Apply search + filter, then sort.
  const filtered = useMemo(() => {
    const addressCmp = (a: AddressStatus, b: AddressStatus): number => {
      const street = a.property.streetName.localeCompare(b.property.streetName);
      if (street !== 0) return street;
      return a.property.houseNumber.localeCompare(b.property.houseNumber, undefined, {
        numeric: true,
      });
    };

    let out = addresses;
    if (search) {
      const q = search.toLowerCase();
      out = out.filter((a) =>
        `${a.property.houseNumber} ${a.property.streetName}`.toLowerCase().includes(q),
      );
    }
    out = out.filter((a) => matchesFilter(a, actionsByAddress[a.property.id] ?? null, filter));

    const sorted = [...out];
    sorted.sort((a, b) => {
      if (sort === "alpha") return addressCmp(a, b);
      if (sort === "laterals") {
        const al = a.laterals.length + a.branches.length;
        const bl = b.laterals.length + b.branches.length;
        if (bl !== al) return bl - al;
        return addressCmp(a, b);
      }
      if (sort === "recent") {
        const diff =
          lastActivityMs(actionsByAddress[b.property.id] ?? null) -
          lastActivityMs(actionsByAddress[a.property.id] ?? null);
        if (diff !== 0) return diff;
        return addressCmp(a, b);
      }
      // actions (default): most diagnostics first, then verdict urgency,
      // then address.
      const issueDiff = b.diagnostics.length - a.diagnostics.length;
      if (issueDiff !== 0) return issueDiff;
      const av = VERDICT_SORT_PRIORITY[deriveVerdict(a).tone] ?? 2;
      const bv = VERDICT_SORT_PRIORITY[deriveVerdict(b).tone] ?? 2;
      if (av !== bv) return av - bv;
      return addressCmp(a, b);
    });
    return sorted;
  }, [addresses, actionsByAddress, search, filter, sort]);

  const dense = filtered.length > PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = dense
    ? filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)
    : filtered;

  const needsAttention = completionStats.required - completionStats.done;
  const sidecarTotal = sidecarRollup.cleanout + sidecarRollup.jetting + sidecarRollup.escalation;
  const groupRollupEntries: Array<[DiagnosticGroup, number]> = DIAGNOSTIC_GROUP_ORDER.map(
    (g) => [g, groupRollup.get(g) ?? 0] as [DiagnosticGroup, number],
  ).filter(([, n]) => n > 0);

  return (
    <div className="space-y-3">
      {/* Compact header — done count + progress + diagnostic + sidecar rollups. */}
      <div className="bg-white rounded-lg shadow p-4 space-y-3">
        <div className="flex items-baseline justify-between gap-3 flex-wrap">
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-gray-900">
              {completionStats.done}
              <span className="text-gray-400 font-medium">/{completionStats.required}</span>
            </span>
            <span className="text-sm text-gray-600">addresses done</span>
            <span
              className={cn(
                "text-sm font-semibold ml-1",
                completionStats.donePct >= 80
                  ? "text-green-600"
                  : completionStats.donePct >= 50
                    ? "text-amber-600"
                    : "text-gray-500",
              )}
            >
              {completionStats.donePct}%
            </span>
          </div>
          {needsAttention > 0 && (
            <span className="text-xs text-gray-500">
              {needsAttention} need{needsAttention === 1 ? "s" : ""} attention
            </span>
          )}
        </div>
        <div
          className="h-1.5 w-full rounded-full bg-gray-100 overflow-hidden"
          role="progressbar"
          aria-valuenow={completionStats.donePct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={cn(
              "h-full transition-all",
              completionStats.donePct >= 80
                ? "bg-green-500"
                : completionStats.donePct >= 50
                  ? "bg-amber-500"
                  : "bg-gray-400",
            )}
            style={{ width: `${completionStats.donePct}%` }}
          />
        </div>
        {/* Diagnostic-group rollup — one entry per non-empty
         *  PM-action-equivalence group. Same six-group taxonomy used by
         *  the row chips, so the visual language matches header to row. */}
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
        {sidecarTotal > 0 && (
          <div className="text-xs text-gray-500 flex flex-wrap gap-x-3 gap-y-1">
            {sidecarRollup.cleanout > 0 && (
              <span>
                <span className="font-semibold text-orange-700">{sidecarRollup.cleanout}</span> need
                cleanout
              </span>
            )}
            {sidecarRollup.jetting > 0 && (
              <span>
                <span className="font-semibold text-blue-700">{sidecarRollup.jetting}</span> need
                jetting
              </span>
            )}
            {sidecarRollup.escalation > 0 && (
              <span>
                <span className="font-semibold text-red-700">{sidecarRollup.escalation}</span>{" "}
                access escalation
              </span>
            )}
          </div>
        )}
      </div>

      {/* Filter + search bar */}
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
              placeholder="Search address..."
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

        {/* Mobile-only filter toggle + sort */}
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
                {FILTER_GROUPS.find((g) => g.value === filter)?.label}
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

        {/* Chip row — always visible on sm+, toggled on mobile. */}
        <div
          className={cn(
            "sm:flex sm:flex-wrap sm:items-center sm:gap-3",
            mobileFiltersOpen ? "flex flex-wrap items-center gap-3" : "hidden",
          )}
        >
          <div className="flex gap-1.5 flex-wrap">
            {FILTER_GROUPS.map(({ value, label }) => {
              const count = chipCounts[value];
              const empty = count === 0 && value !== "all";
              return (
                <button
                  key={value}
                  onClick={() => {
                    setFilter(value);
                    setPage(1);
                  }}
                  disabled={empty}
                  className={cn(
                    "inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full border transition-colors",
                    filter === value
                      ? "bg-[#1e3a5f] text-white border-[#1e3a5f]"
                      : empty
                        ? "bg-gray-50 text-gray-300 border-gray-200 cursor-default"
                        : "bg-white text-gray-600 border-gray-300 hover:bg-gray-50",
                  )}
                >
                  <span>{label}</span>
                  <span
                    className={cn(
                      "text-[10px] font-semibold tabular-nums",
                      filter === value
                        ? "text-white/80"
                        : empty
                          ? "text-gray-300"
                          : "text-gray-400",
                    )}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* List */}
      {addresses.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-8 text-center text-sm text-gray-500">
          No lateral taps recorded yet.
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-8 text-center text-sm text-gray-500">
          No addresses match the current filters.
        </div>
      ) : (
        <div className="bg-white rounded-lg shadow overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 bg-gray-50 flex items-center justify-between">
            <span className="text-sm font-semibold text-gray-700">
              Addresses ({filtered.length}
              {filtered.length !== addresses.length ? ` of ${addresses.length}` : ""})
            </span>
            {mapCenter && mapLaterals && (
              <button
                type="button"
                onClick={() => setShowMap(true)}
                className="text-xs text-blue-600 hover:underline"
              >
                View Map
              </button>
            )}
          </div>
          <div className="divide-y divide-gray-100">
            {visible.map((addr) => (
              <AddressRow
                key={addr.property.id}
                projectId={projectId}
                addr={addr}
                actionItems={actionItemsByPropertyId[addr.property.id] ?? []}
                actions={actionsByAddress[addr.property.id] ?? null}
                propertiesById={propertiesById}
                expanded={expandedId === addr.property.id}
                onToggle={() =>
                  setExpandedId((prev) => (prev === addr.property.id ? null : addr.property.id))
                }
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

      {/* Completion map modal */}
      {mapCenter && mapLaterals && (
        <Modal
          open={showMap}
          onClose={() => setShowMap(false)}
          className="max-w-4xl max-h-[90vh] flex flex-col overflow-hidden p-0"
        >
          <div className="px-6 py-4 shrink-0 flex items-center justify-between">
            <h3 className="text-lg font-semibold text-gray-900">Address Map</h3>
            <button
              type="button"
              onClick={() => setShowMap(false)}
              className="p-1 text-gray-400 hover:text-gray-600 rounded hover:bg-gray-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex-1 min-h-0">
            <CompletionMap center={mapCenter} laterals={mapLaterals} />
          </div>
        </Modal>
      )}
    </div>
  );
}

// =============================================================================
// Row
// =============================================================================

function AddressRow({
  projectId,
  addr,
  actionItems,
  actions,
  propertiesById,
  expanded,
  onToggle,
  isPmPlus,
}: {
  projectId: number;
  addr: AddressStatus;
  actionItems: ActionItem[];
  actions: SerializedActionBundle | null;
  propertiesById: Map<number, PropertyRef>;
  expanded: boolean;
  onToggle: () => void;
  isPmPlus: boolean;
}) {
  const verdict = deriveVerdict(addr);
  const verdictStyle = VERDICT_STYLES[verdict.tone];
  const addressLabel = `${addr.property.houseNumber} ${addr.property.streetName}`;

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
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={cn(
                "text-sm font-medium",
                addr.obligationLevel === TapObligationLevel.nr ? "text-gray-400" : "text-gray-900",
              )}
            >
              {addressLabel}
            </span>
            {addr.obligationLevel === TapObligationLevel.pl && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200">
                PL
              </span>
            )}
            {addr.obligationLevel === TapObligationLevel.nr && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-100 text-gray-500 border border-gray-200">
                NR
              </span>
            )}
          </div>
          {/* PM action items — synthesis-layer output, collapsed across
           *  diagnostic kinds that describe the same physical event. */}
          <ActionItemChips items={actionItems} />
          {/* Sidecar action chips — separate strip per spec. */}
          <SidecarChips actions={actions} />
          {/* Verdict line — server-authoritative completeness summary. */}
          <div
            className={cn(
              "text-xs font-medium mt-1 flex items-center gap-1.5",
              verdictStyle.className,
            )}
          >
            <span className="text-sm leading-none">{verdictStyle.icon}</span>
            <span>{verdict.text}</span>
          </div>
          {/* Pending-request hint — pairs the verdict with the open
           *  cleanout/jetting that explains why work is paused. */}
          {(verdict.tone === "attention" || verdict.tone === "pending") &&
            (() => {
              const hint = derivePendingRequestHint(actions);
              if (!hint) return null;
              return <div className="text-[11px] text-gray-500 mt-0.5 ml-4.5">{hint}</div>;
            })()}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-gray-100 bg-gray-50/50 px-4 py-3 space-y-3">
          <div className="flex justify-end">
            <Link
              href={`/projects/${projectId}/addresses/${addr.property.id}`}
              className="text-xs font-medium text-[#1e3a5f] hover:underline"
            >
              Open full page →
            </Link>
          </div>
          {addr.laterals.length > 0 && <LateralList laterals={addr.laterals} isPmPlus={isPmPlus} />}
          {addr.branches.length > 0 && (
            <BranchList
              branches={addr.branches}
              addressPropertyId={addr.property.id}
              propertiesById={propertiesById}
              isPmPlus={isPmPlus}
            />
          )}
          {actions && <ActionsPanel actions={actions} />}
        </div>
      )}
    </div>
  );
}

// =============================================================================
// Expanded-view panels
// =============================================================================

function LateralList({ laterals, isPmPlus }: { laterals: LateralStatus[]; isPmPlus: boolean }) {
  return (
    <div className="bg-white rounded border border-gray-200 p-3 space-y-2">
      <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mb-1">
        Laterals ({laterals.length})
      </div>
      {laterals.map((lat) => (
        <LateralDetail key={lat.key} lateral={lat} isPmPlus={isPmPlus} />
      ))}
    </div>
  );
}

/**
 * Renders every branch in `addr.branches[]` — no exceptions. The 170
 * Spec Way bug (verdict claims "2 unlinked branches", expanded view
 * shows zero) is structurally impossible here because we iterate the
 * server payload directly, not a client-derived bucket.
 */
function BranchList({
  branches,
  addressPropertyId,
  propertiesById,
  isPmPlus,
}: {
  branches: BranchStatus[];
  addressPropertyId: number;
  propertiesById: Map<number, PropertyRef>;
  isPmPlus: boolean;
}) {
  return (
    <div className="bg-white rounded border border-gray-200 p-3 space-y-2">
      <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mb-1">
        Branches ({branches.length})
      </div>
      {branches.map((branch) => {
        const ownership = classifyBranchOwnership(branch, addressPropertyId);
        const inboundParent =
          ownership === "inbound"
            ? inboundParentLabel(branch, propertiesById, addressPropertyId)
            : null;
        // Building hint pulls from the first declaring tap (per spec
        // a branch normally has one declaring tap; >1 surfaces as
        // `branch_conflicting_declarations`).
        const declTap = branch.declaringTaps[0] ?? null;
        const parentLateral = declTap?.lateralId ?? branch.lateralId ?? "?";
        // BranchDetail's `source` discriminates rendering — it shows
        // an "unlinked" badge when source === "unlinked", "← parent"
        // when source === "inbound", or just the parent lateral when
        // "local". Map ownership accordingly; the row-level
        // diagnostic chips handle unlinked verdicts independently.
        const detailSource: "local" | "inbound" | "unlinked" =
          branch.status === "unlinked" ? "unlinked" : ownership;
        return (
          <div key={branch.key} className="flex items-start gap-2">
            <OwnershipBadge ownership={ownership} />
            <div className="flex-1 min-w-0">
              <BranchDetail
                branchId={branch.branchId}
                building={declTap?.building ?? null}
                branch={branch}
                parentLateral={parentLateral}
                source={detailSource}
                crossAddress={inboundParent}
                isPmPlus={isPmPlus}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function OwnershipBadge({ ownership }: { ownership: BranchOwnership }) {
  const className =
    ownership === "local"
      ? "bg-gray-50 text-gray-600 border-gray-200"
      : "bg-indigo-50 text-indigo-700 border-indigo-200";
  return (
    <span
      className={cn(
        "text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded border mt-1 shrink-0",
        className,
      )}
      title={OWNERSHIP_LABEL[ownership]}
    >
      {ownership}
    </span>
  );
}

// =============================================================================
// Diagnostic + sidecar chip strips
// =============================================================================

/**
 * PM action item chips on the row. Each chip = one synthesis-layer
 * ActionItem. Severity drives the leading-dot color; blockers get
 * stronger emphasis. Tooltip enumerates the item's title +
 * `derivedFrom` diagnostic kinds for audit traceability. Spec:
 * `docs/pipe-tree/action-items.md`.
 */
function ActionItemChips({ items }: { items: ActionItem[] }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1.5">
      {items.map((item) => {
        const severityClass =
          item.severity === "blocker"
            ? "bg-red-500"
            : item.severity === "error"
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
 * Sidecar action chips — separate strip from diagnostics per spec.
 * Renders open cleanout / jetting / access-escalation with photo
 * counts where applicable.
 */
function SidecarChips({ actions }: { actions: SerializedActionBundle | null }) {
  if (!actions) return null;
  const cleanoutOpen = actions.cleanoutRequests.filter((r) => !r.resolved);
  const jettingOpen = actions.jettingRequests.filter((r) => !r.resolved);
  const escalation = actions.customerAccess.qualifyingEscalation;
  const photoSum = (rs: SerializedAction[]) => rs.reduce((s, r) => s + r.attachments.length, 0);
  const chips: { label: string; photoCount: number; className: string }[] = [];
  if (cleanoutOpen.length > 0)
    chips.push({
      label: `Needs cleanout${cleanoutOpen.length > 1 ? ` ×${cleanoutOpen.length}` : ""}`,
      photoCount: photoSum(cleanoutOpen),
      className: "bg-orange-50 text-orange-800 border-orange-200",
    });
  if (jettingOpen.length > 0)
    chips.push({
      label: `Needs jetting${jettingOpen.length > 1 ? ` ×${jettingOpen.length}` : ""}`,
      photoCount: photoSum(jettingOpen),
      className: "bg-blue-50 text-blue-800 border-blue-200",
    });
  if (escalation)
    chips.push({
      label: "Access escalation",
      photoCount: 0,
      className: "bg-red-50 text-red-700 border-red-200",
    });
  if (chips.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1.5">
      {chips.map((c) => (
        <span
          key={c.label}
          className={cn(
            "inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded border",
            c.className,
          )}
        >
          {c.label}
          {c.photoCount > 0 && (
            <span
              className="text-[9px] font-normal opacity-75"
              title={`${c.photoCount} photo${c.photoCount === 1 ? "" : "s"} attached`}
            >
              · {c.photoCount} 📷
            </span>
          )}
        </span>
      ))}
    </div>
  );
}

// =============================================================================
// Actions panel (expanded-view sidebar) — unchanged from previous version.
// Sidecar requests + customer access + notes, deduplicated and grouped.
// =============================================================================

function ActionsPanel({ actions }: { actions: SerializedActionBundle }) {
  const hasContent =
    actions.cleanoutRequests.length > 0 ||
    actions.jettingRequests.length > 0 ||
    actions.notes.length > 0 ||
    actions.customerAccess.attempts > 0;

  if (!hasContent) return null;

  return (
    <div className="bg-white rounded border border-gray-200 p-3 space-y-3">
      <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide">
        Action items
      </div>
      {actions.cleanoutRequests.length > 0 && (
        <ActionSection title="Cleanout requests" items={actions.cleanoutRequests} kind="cleanout" />
      )}
      {actions.jettingRequests.length > 0 && (
        <ActionSection title="Jetting requests" items={actions.jettingRequests} kind="jetting" />
      )}
      {actions.customerAccess.attempts > 0 && (
        <div className="text-xs text-gray-600">
          <span className="font-semibold text-gray-700">Customer access:</span>{" "}
          {actions.customerAccess.attempts} attempt
          {actions.customerAccess.attempts === 1 ? "" : "s"}
          {actions.customerAccess.lastAttempt && (
            <span className="text-gray-400">
              {" "}
              · last {formatShortDate(actions.customerAccess.lastAttempt)}
            </span>
          )}
          {actions.customerAccess.qualifyingEscalation && (
            <span className="ml-2 text-red-600 font-medium">{"⚠"} escalation threshold met</span>
          )}
        </div>
      )}
      {actions.notes.length > 0 && (
        <ActionSection title="Notes" items={actions.notes} kind="note" />
      )}
    </div>
  );
}

interface ActionGroup {
  primary: SerializedAction;
  duplicates: SerializedAction[];
  earliestDate: string;
  latestDate: string;
  anyResolved: boolean;
  resolvedBy: SerializedAction["resolvedBy"];
  count: number;
}

function dedupeActionItems(items: SerializedAction[]): ActionGroup[] {
  const groups = new Map<string, SerializedAction[]>();
  for (const item of items) {
    const key =
      item.type === "note"
        ? `note:${item.id}`
        : `${item.lateralId ?? ""}|${item.branchId ?? ""}|${item.type}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }

  const result: ActionGroup[] = [];
  for (const bucket of groups.values()) {
    const sorted = [...bucket].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime(),
    );
    const primary = sorted[0];
    const duplicates = sorted.slice(1);
    const anyResolved = sorted.some((it) => it.resolved);
    const directResolution = sorted.find(
      (it) =>
        it.resolvedBy && (it.resolvedBy.source === "install" || it.resolvedBy.source === "jetting"),
    );
    const fallbackResolution = sorted.find((it) => it.resolvedBy);
    result.push({
      primary,
      duplicates,
      earliestDate: primary.date,
      latestDate: sorted[sorted.length - 1].date,
      anyResolved,
      resolvedBy: (directResolution ?? fallbackResolution)?.resolvedBy ?? null,
      count: sorted.length,
    });
  }

  return result.sort((a, b) => {
    if (a.anyResolved !== b.anyResolved) return a.anyResolved ? 1 : -1;
    return new Date(b.earliestDate).getTime() - new Date(a.earliestDate).getTime();
  });
}

function resolvedLabelFor(group: ActionGroup): string {
  if (!group.resolvedBy) return "Open";
  switch (group.resolvedBy.source) {
    case "install":
      return "Installed";
    case "jetting":
      return "Jetted";
    case "inspection":
      return "Superseded";
  }
}

function ActionSection({
  title,
  items,
  kind,
}: {
  title: string;
  items: SerializedAction[];
  kind: "cleanout" | "jetting" | "note";
}) {
  const hideStatus = kind === "note";
  const groups = dedupeActionItems(items);
  return (
    <div>
      <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide mb-1">
        {title}
      </div>
      <div className="space-y-1.5">
        {groups.map((group) => {
          const item = group.primary;
          const label = resolvedLabelFor(group);
          const body = (
            <div
              className={cn(
                "text-xs px-2 py-1.5 rounded transition-colors",
                group.anyResolved
                  ? "bg-green-50/50 hover:bg-green-50"
                  : "bg-amber-50/50 hover:bg-amber-50",
              )}
            >
              <div className="flex items-center gap-1.5 flex-wrap">
                {!hideStatus && (
                  <span
                    className={cn(
                      "text-[9px] font-semibold uppercase px-1 py-0.5 rounded",
                      group.anyResolved
                        ? "bg-green-100 text-green-700"
                        : "bg-amber-100 text-amber-700",
                    )}
                  >
                    {label}
                  </span>
                )}
                {(item.lateralId || item.branchId) && (
                  <span className="text-[10px] text-gray-500">
                    {item.lateralId}
                    {item.branchId ? ` / ${item.branchId}` : ""}
                  </span>
                )}
                <span className="text-[10px] text-gray-400">
                  {formatShortDate(group.earliestDate)} {"·"} {item.operator}
                </span>
                {group.count > 1 && (
                  <span
                    className="text-[9px] font-semibold bg-gray-200 text-gray-700 px-1 py-0.5 rounded"
                    title={`Requested ${group.count} times. Latest: ${formatShortDate(group.latestDate)}`}
                  >
                    {group.count}×
                  </span>
                )}
                <span className="text-[10px] text-blue-600 ml-auto">View source ›</span>
              </div>
              {item.reason && <div className="text-gray-700 mt-0.5">{item.reason}</div>}
              {item.notes && <div className="text-gray-500 mt-0.5">{item.notes}</div>}
              {item.attachments.length > 0 && (
                <div className="mt-1.5" onClick={(e) => e.stopPropagation()}>
                  <PhotoStrip attachments={item.attachments} />
                </div>
              )}
              {group.anyResolved && group.resolvedBy && (
                <div className="text-[10px] text-green-700 mt-0.5">
                  {"→"}{" "}
                  {group.resolvedBy.source === "inspection"
                    ? `superseded by successful inspection on ${formatShortDate(group.resolvedBy.date)}`
                    : `resolved${
                        group.resolvedBy.operator ? ` by ${group.resolvedBy.operator}` : ""
                      } on ${formatShortDate(group.resolvedBy.date)}`}
                </div>
              )}
            </div>
          );
          return (
            <Link key={item.id} href={`/submissions/${item.submissionId}`} className="block">
              {body}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function formatShortDate(iso: string): string {
  // Inputs are all work dates — calendar days at UTC midnight (`@db.Date`).
  // Format in UTC so they aren't shifted to the prior day.
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });
}
