"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera,
  DoorOpen,
  Droplets,
  HardHat,
  Hammer,
  MapPin,
  Search,
  Sparkles,
  StickyNote,
  TrafficCone,
  Wrench,
  X,
} from "lucide-react";
import { EntryType, EntryTypeLabel } from "@/lib/enum-metadata";
import { cn } from "@/lib/utils";

type GroupKey = "Inspection" | "Request" | "Resolution" | "Note";
type PipeFlavor = "M" | "L" | "B" | null;

type LucideIcon = typeof Camera;

interface EntryTypeMeta {
  group: GroupKey;
  flavor: PipeFlavor;
  Icon: LucideIcon;
}

const ENTRY_META = {
  [EntryType.mainline_inspection]: { group: "Inspection", flavor: "M", Icon: Camera },
  [EntryType.lateral_inspection]: { group: "Inspection", flavor: "L", Icon: Camera },
  [EntryType.branch_inspection]: { group: "Inspection", flavor: "B", Icon: Camera },

  [EntryType.customer_access]: { group: "Request", flavor: null, Icon: DoorOpen },
  [EntryType.mainline_jetting_request]: { group: "Request", flavor: "M", Icon: Droplets },
  [EntryType.lateral_jetting_request]: { group: "Request", flavor: "L", Icon: Droplets },
  [EntryType.branch_jetting_request]: { group: "Request", flavor: "B", Icon: Droplets },
  [EntryType.lateral_cleanout_request]: { group: "Request", flavor: "L", Icon: HardHat },
  [EntryType.branch_cleanout_request]: { group: "Request", flavor: "B", Icon: HardHat },
  [EntryType.traffic_control_request]: { group: "Request", flavor: null, Icon: TrafficCone },
  [EntryType.repair_request]: { group: "Request", flavor: null, Icon: Wrench },

  [EntryType.mainline_jetting]: { group: "Resolution", flavor: "M", Icon: Droplets },
  [EntryType.lateral_jetting]: { group: "Resolution", flavor: "L", Icon: Droplets },
  [EntryType.branch_jetting]: { group: "Resolution", flavor: "B", Icon: Droplets },
  [EntryType.lateral_cleaning]: { group: "Resolution", flavor: "L", Icon: Sparkles },
  [EntryType.branch_cleaning]: { group: "Resolution", flavor: "B", Icon: Sparkles },
  [EntryType.lateral_cleanout_install]: { group: "Resolution", flavor: "L", Icon: Hammer },
  [EntryType.branch_cleanout_install]: { group: "Resolution", flavor: "B", Icon: Hammer },

  [EntryType.note]: { group: "Note", flavor: null, Icon: StickyNote },
  [EntryType.address_note]: { group: "Note", flavor: null, Icon: MapPin },
} as const satisfies Record<EntryType, EntryTypeMeta>;

const PICKER_GROUPS: { label: GroupKey; types: EntryType[] }[] = [
  {
    label: "Inspection",
    types: [
      EntryType.mainline_inspection,
      EntryType.lateral_inspection,
      EntryType.branch_inspection,
    ],
  },
  {
    label: "Request",
    types: [
      EntryType.customer_access,
      EntryType.mainline_jetting_request,
      EntryType.lateral_jetting_request,
      EntryType.branch_jetting_request,
      EntryType.lateral_cleanout_request,
      EntryType.branch_cleanout_request,
      EntryType.traffic_control_request,
      EntryType.repair_request,
    ],
  },
  {
    label: "Resolution",
    types: [
      EntryType.mainline_jetting,
      EntryType.lateral_jetting,
      EntryType.branch_jetting,
      EntryType.lateral_cleaning,
      EntryType.branch_cleaning,
      EntryType.lateral_cleanout_install,
      EntryType.branch_cleanout_install,
    ],
  },
  { label: "Note", types: [EntryType.note, EntryType.address_note] },
];

interface GroupTone {
  card: string;
  iconWrap: string;
  iconText: string;
  chip: string;
  header: string;
}

const GROUP_TONE: Record<GroupKey, GroupTone> = {
  Inspection: {
    card: "border-blue-200 bg-blue-50 hover:bg-blue-100 active:bg-blue-200",
    iconWrap: "bg-blue-100",
    iconText: "text-blue-700",
    chip: "bg-blue-700 text-white",
    header: "text-blue-700",
  },
  Request: {
    card: "border-amber-200 bg-amber-50 hover:bg-amber-100 active:bg-amber-200",
    iconWrap: "bg-amber-100",
    iconText: "text-amber-700",
    chip: "bg-amber-700 text-white",
    header: "text-amber-700",
  },
  Resolution: {
    card: "border-emerald-200 bg-emerald-50 hover:bg-emerald-100 active:bg-emerald-200",
    iconWrap: "bg-emerald-100",
    iconText: "text-emerald-700",
    chip: "bg-emerald-700 text-white",
    header: "text-emerald-700",
  },
  Note: {
    card: "border-gray-200 bg-gray-50 hover:bg-gray-100 active:bg-gray-200",
    iconWrap: "bg-gray-100",
    iconText: "text-gray-700",
    chip: "bg-gray-700 text-white",
    header: "text-gray-600",
  },
};

const ALL_TYPES = PICKER_GROUPS.flatMap((g) => g.types);

interface EntryPickerModalProps {
  onClose: () => void;
  onSelect: (entryType: EntryType) => void;
}

export function EntryPickerModal({ onClose, onSelect }: EntryPickerModalProps) {
  const [search, setSearch] = useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const cardRefs = useRef<Map<number, HTMLButtonElement>>(new Map());

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  useEffect(() => {
    const isDesktop = window.matchMedia("(min-width: 640px)").matches;
    if (isDesktop) {
      requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    return ALL_TYPES.filter((typeId) => EntryTypeLabel[typeId].toLowerCase().includes(q));
  }, [search]);

  const flatNav = useMemo(() => filtered ?? ALL_TYPES, [filtered]);

  const focusCardAt = useCallback((idx: number) => {
    cardRefs.current.get(idx)?.focus();
  }, []);

  const onCardKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
      let next = -1;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") next = idx + 1;
      else if (e.key === "ArrowLeft" || e.key === "ArrowUp") next = idx - 1;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = flatNav.length - 1;
      if (next >= 0 && next < flatNav.length) {
        e.preventDefault();
        focusCardAt(next);
      }
    },
    [flatNav.length, focusCardAt],
  );

  const onSearchKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "ArrowDown" && flatNav.length > 0) {
        e.preventDefault();
        focusCardAt(0);
      } else if (e.key === "Enter" && flatNav.length === 1) {
        e.preventDefault();
        onSelect(flatNav[0]);
      }
    },
    [flatNav, focusCardAt, onSelect],
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full flex-col rounded-t-2xl bg-white shadow-xl sm:max-h-[80vh] sm:w-[92vw] sm:max-w-3xl sm:rounded-2xl"
        role="dialog"
        aria-modal="true"
        aria-label="Add entry"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-gray-200 p-3">
          <Search className="h-5 w-5 shrink-0 text-gray-400" />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Search entries..."
            aria-label="Search entry types"
            className="flex-1 bg-transparent text-sm placeholder:text-gray-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md p-1 text-gray-500 hover:bg-gray-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto p-4">
          {filtered ? (
            <FilteredGrid
              types={filtered}
              query={search}
              cardRefs={cardRefs}
              onSelect={onSelect}
              onCardKeyDown={onCardKeyDown}
            />
          ) : (
            <GroupedView cardRefs={cardRefs} onSelect={onSelect} onCardKeyDown={onCardKeyDown} />
          )}
        </div>
      </div>
    </div>
  );
}

interface GroupedViewProps {
  cardRefs: React.MutableRefObject<Map<number, HTMLButtonElement>>;
  onSelect: (typeId: EntryType) => void;
  onCardKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => void;
}

function GroupedView({ cardRefs, onSelect, onCardKeyDown }: GroupedViewProps) {
  return (
    <>
      {PICKER_GROUPS.map((group, groupIdx) => {
        const baseIdx = PICKER_GROUPS.slice(0, groupIdx).reduce(
          (sum, g) => sum + g.types.length,
          0,
        );
        return (
          <section key={group.label}>
            <SectionHeader className={GROUP_TONE[group.label].header}>{group.label}</SectionHeader>
            <CardGrid>
              {group.types.map((typeId, i) => (
                <EntryCard
                  key={typeId}
                  typeId={typeId}
                  navIndex={baseIdx + i}
                  cardRefs={cardRefs}
                  onClick={() => onSelect(typeId)}
                  onKeyDown={onCardKeyDown}
                />
              ))}
            </CardGrid>
          </section>
        );
      })}
    </>
  );
}

interface FilteredGridProps {
  types: EntryType[];
  query: string;
  cardRefs: React.MutableRefObject<Map<number, HTMLButtonElement>>;
  onSelect: (typeId: EntryType) => void;
  onCardKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => void;
}

function FilteredGrid({ types, query, cardRefs, onSelect, onCardKeyDown }: FilteredGridProps) {
  if (types.length === 0) {
    return (
      <p className="py-8 text-center text-sm text-gray-500">
        No entries match &ldquo;{query}&rdquo;
      </p>
    );
  }
  return (
    <CardGrid>
      {types.map((typeId, i) => (
        <EntryCard
          key={typeId}
          typeId={typeId}
          navIndex={i}
          cardRefs={cardRefs}
          onClick={() => onSelect(typeId)}
          onKeyDown={onCardKeyDown}
        />
      ))}
    </CardGrid>
  );
}

function SectionHeader({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <h3 className={cn("mb-2 text-xs font-medium uppercase tracking-wide", className)}>
      {children}
    </h3>
  );
}

function CardGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">{children}</div>;
}

interface EntryCardProps {
  typeId: EntryType;
  navIndex: number;
  cardRefs: React.MutableRefObject<Map<number, HTMLButtonElement>>;
  onClick: () => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => void;
}

function EntryCard({ typeId, navIndex, cardRefs, onClick, onKeyDown }: EntryCardProps) {
  const meta = ENTRY_META[typeId];
  if (!meta) return null;
  const tone = GROUP_TONE[meta.group];
  const Icon = meta.Icon;
  return (
    <button
      type="button"
      ref={(el) => {
        if (el) cardRefs.current.set(navIndex, el);
        else cardRefs.current.delete(navIndex);
      }}
      onClick={onClick}
      onKeyDown={(e) => onKeyDown(e, navIndex)}
      className={cn(
        "relative flex min-h-22 flex-col items-start gap-2 rounded-lg border p-3 text-left transition-colors",
        "focus:outline-none focus:ring-2 focus:ring-offset-1 focus:ring-[#1e3a5f]",
        tone.card,
      )}
    >
      <div className={cn("rounded-md p-1.5", tone.iconWrap)}>
        <Icon className={cn("h-5 w-5", tone.iconText)} />
      </div>
      {meta.flavor && (
        <span
          className={cn(
            "absolute right-2 top-2 inline-flex h-5 w-5 items-center justify-center rounded-md text-[0.65rem] font-bold",
            tone.chip,
          )}
          aria-label={meta.flavor === "M" ? "Mainline" : meta.flavor === "L" ? "Lateral" : "Branch"}
        >
          {meta.flavor}
        </span>
      )}
      <span className="text-sm font-medium leading-tight text-gray-800">
        {EntryTypeLabel[typeId]}
      </span>
    </button>
  );
}
