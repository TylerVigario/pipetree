"use client";

import { useState, useMemo, useRef } from "react";
import { useUrlEnum } from "./use-url-filter-state";
import { Video, Map, Check, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { PipeType, PipeTypeLabel, ResultCode, type FileType } from "@/lib/enum-metadata";
import { PhotoStrip, type PipeTreeAttachment } from "./pipe-tree-view";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/modal";

// ============================================================================
// Types
// ============================================================================

export interface ReviewEntry {
  id: number;
  pipe: PipeType | null;
  segment: string;
  address: string | null;
  lateralId: string | null;
  branchId: string | null;
  distance: number | null;
  resultCode: ResultCode | null;
  operatorInitials: string;
  date: string;
  notes: string | null;
  videoReceivedAt: string | null;
  mapUpdatedAt: string | null;
  attachments: PipeTreeAttachment[];
  submissionMaps: {
    id: number;
    filePath: string;
    fileName: string;
    fileType: FileType;
  }[];
}

type Filter = "all" | "needs_review" | "partial" | "reviewed";

// ============================================================================
// Helpers
// ============================================================================

function reviewState(e: ReviewEntry): "needs_review" | "partial" | "reviewed" {
  const v = e.videoReceivedAt !== null;
  const m = e.mapUpdatedAt !== null;
  if (v && m) return "reviewed";
  if (v || m) return "partial";
  return "needs_review";
}

function pipeLabel(t: PipeType | null): string {
  return t ? PipeTypeLabel[t] : "Other";
}

function pipeBadge(t: PipeType | null): string {
  if (t === PipeType.mainline) return "bg-emerald-100 text-emerald-700";
  if (t === PipeType.lateral) return "bg-purple-100 text-[#7a5ba3]";
  if (t === PipeType.branch) return "bg-purple-50 text-[#7a5ba3]";
  return "bg-gray-100 text-gray-600";
}

function fmtDate(iso: string): string {
  // Work date — a calendar day at UTC midnight; format in UTC so it isn't
  // shifted to the prior day by an operating-zone render.
  return new Date(iso).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });
}

const STATUS_ORDER: Record<string, number> = { needs_review: 0, partial: 1, reviewed: 2 };

// ============================================================================
// Component
// ============================================================================

export function ReviewTab({ entries: initial }: { entries: ReviewEntry[] }) {
  const [entries, setEntries] = useState(initial);
  // URL-backed so the filter survives a refresh and is shareable.
  const [filter, setFilter] = useUrlEnum<Filter>(
    "filter",
    ["all", "needs_review", "partial", "reviewed"],
    "all",
  );
  const [modalEntry, setModalEntry] = useState<ReviewEntry | null>(null);
  const [pending, setPending] = useState<Set<number>>(new Set());

  const stats = useMemo(() => {
    let needsReview = 0;
    let partial = 0;
    let reviewed = 0;
    for (const e of entries) {
      const s = reviewState(e);
      if (s === "needs_review") needsReview++;
      else if (s === "partial") partial++;
      else reviewed++;
    }
    return { total: entries.length, needsReview, partial, reviewed };
  }, [entries]);

  // Stable sort order — computed once from the initial state so entries
  // don't jump around as the PM checks them off. Only the filter narrows
  // the list; position stays fixed within a filter.
  const stableOrder = useMemo(() => {
    const order = new globalThis.Map<number, number>();
    const sorted = [...initial].sort(
      (a, b) =>
        (STATUS_ORDER[reviewState(a)] ?? 0) - (STATUS_ORDER[reviewState(b)] ?? 0) ||
        new Date(a.date).getTime() - new Date(b.date).getTime(),
    );
    sorted.forEach((e, i) => order.set(e.id, i));
    return order;
  }, [initial]);

  const filtered = useMemo(() => {
    let out = entries;
    if (filter !== "all") out = out.filter((e) => reviewState(e) === filter);
    return [...out].sort((a, b) => (stableOrder.get(a.id) ?? 0) - (stableOrder.get(b.id) ?? 0));
  }, [entries, filter, stableOrder]);

  const pct = stats.total > 0 ? Math.round((stats.reviewed / stats.total) * 100) : 0;

  const toggle = async (entryId: number, step: "videoReceived" | "mapUpdated") => {
    const entry = entries.find((e) => e.id === entryId);
    if (!entry) return;
    const field = step === "videoReceived" ? "videoReceivedAt" : "mapUpdatedAt";
    const wasSet = entry[field] !== null;

    setPending((p) => new Set(p).add(entryId));
    // Optimistic
    setEntries((prev) =>
      prev.map((e) =>
        e.id === entryId ? { ...e, [field]: wasSet ? null : new Date().toISOString() } : e,
      ),
    );

    try {
      const res = await fetch(`/api/entries/${entryId}/verify`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ step, completed: !wasSet }),
      });
      if (!res.ok) {
        // Revert
        setEntries((prev) => prev.map((e) => (e.id === entryId ? entry : e)));
      }
    } finally {
      setPending((p) => {
        const next = new Set(p);
        next.delete(entryId);
        return next;
      });
    }
  };

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="bg-white rounded-lg shadow p-4 space-y-3">
        <div className="flex items-baseline justify-between gap-3 flex-wrap">
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-bold text-gray-900">
              {stats.reviewed}
              <span className="text-gray-400 font-medium">/{stats.total}</span>
            </span>
            <span className="text-sm text-gray-600">reviewed</span>
            <span
              className={cn(
                "text-sm font-semibold ml-1",
                pct >= 80 ? "text-green-600" : pct >= 50 ? "text-amber-600" : "text-gray-500",
              )}
            >
              {pct}%
            </span>
          </div>
          {stats.needsReview > 0 && (
            <span className="text-xs text-gray-500">
              {stats.needsReview} need{stats.needsReview === 1 ? "s" : ""} review
            </span>
          )}
        </div>
        <div className="h-1.5 w-full rounded-full bg-gray-100 overflow-hidden">
          <div
            className={cn(
              "h-full transition-all",
              pct >= 80 ? "bg-green-500" : pct >= 50 ? "bg-amber-500" : "bg-gray-400",
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-lg shadow p-4">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { value: "all", label: "All", count: stats.total },
              { value: "needs_review", label: "Needs review", count: stats.needsReview },
              { value: "partial", label: "Partial", count: stats.partial },
              { value: "reviewed", label: "Reviewed", count: stats.reviewed },
            ] as const
          ).map((opt) => (
            <button
              key={opt.value}
              onClick={() => setFilter(opt.value)}
              className={cn(
                "inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full border transition-colors",
                filter === opt.value
                  ? "bg-[#1e3a5f] text-white border-[#1e3a5f]"
                  : opt.count === 0 && opt.value !== "all"
                    ? "bg-gray-50 text-gray-300 border-gray-200"
                    : "bg-white text-gray-600 border-gray-300 hover:bg-gray-50",
              )}
              disabled={opt.count === 0 && opt.value !== "all"}
            >
              {opt.label}
              <span
                className={cn(
                  "text-[10px] font-semibold tabular-nums",
                  filter === opt.value ? "text-white/80" : "text-gray-400",
                )}
              >
                {opt.count}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* List */}
      {filtered.length === 0 ? (
        <div className="bg-white rounded-lg shadow p-8 text-center text-sm text-gray-500">
          {stats.total === 0
            ? "No elected inspections to review."
            : "No entries match the current filter."}
        </div>
      ) : (
        <div className="bg-white rounded-lg shadow divide-y divide-gray-100">
          {filtered.map((entry) => {
            const state = reviewState(entry);
            const liveEntry = entries.find((e) => e.id === entry.id) ?? entry;

            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => setModalEntry(liveEntry)}
                className="w-full text-left px-4 py-2.5 hover:bg-gray-50 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <div
                    className={cn(
                      "w-2 h-2 rounded-full shrink-0",
                      state === "reviewed"
                        ? "bg-green-500"
                        : state === "partial"
                          ? "bg-amber-400"
                          : "bg-gray-300",
                    )}
                  />
                  <div className="flex-1 min-w-0">
                    {entry.address ? (
                      <>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-gray-900 truncate">
                            {entry.address}
                          </span>
                          {entry.lateralId && (
                            <span className="text-xs font-medium text-gray-500">
                              {entry.lateralId}
                            </span>
                          )}
                          {entry.branchId && (
                            <span className="text-xs font-medium text-gray-500">
                              {entry.branchId}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-gray-500 mt-0.5">
                          <span className="text-gray-400">{entry.segment}</span>
                          <span>{entry.operatorInitials}</span>
                          <span>{fmtDate(entry.date)}</span>
                          {entry.distance != null && entry.distance > 0 && (
                            <span className="font-semibold">
                              {Math.round(entry.distance * 10) / 10}ft
                            </span>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={cn(
                              "text-[10px] font-semibold px-1.5 py-0.5 rounded",
                              pipeBadge(entry.pipe),
                            )}
                          >
                            {pipeLabel(entry.pipe)}
                          </span>
                          <span className="text-sm font-medium text-gray-900 truncate">
                            {entry.segment}
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-gray-500 mt-0.5">
                          <span>{entry.operatorInitials}</span>
                          <span>{fmtDate(entry.date)}</span>
                          {entry.distance != null && entry.distance > 0 && (
                            <span className="font-semibold">
                              {Math.round(entry.distance * 10) / 10}ft
                            </span>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                  {/* Compact status icons */}
                  <div className="flex items-center gap-1 shrink-0">
                    <Video
                      className={cn(
                        "w-3.5 h-3.5",
                        liveEntry.videoReceivedAt ? "text-green-500" : "text-gray-300",
                      )}
                    />
                    <Map
                      className={cn(
                        "w-3.5 h-3.5",
                        liveEntry.mapUpdatedAt ? "text-green-500" : "text-gray-300",
                      )}
                    />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Review modal — use live entry state so toggles reflect immediately */}
      <ReviewModal
        entry={modalEntry ? (entries.find((e) => e.id === modalEntry.id) ?? modalEntry) : null}
        pending={pending}
        onToggle={(step) => {
          if (!modalEntry) return;
          void toggle(modalEntry.id, step);
        }}
        onClose={() => setModalEntry(null)}
      />
    </div>
  );
}

// ============================================================================
// Review Modal
// ============================================================================

function ReviewModal({
  entry,
  pending,
  onToggle,
  onClose,
}: {
  entry: ReviewEntry | null;
  pending: Set<number>;
  onToggle: (step: "videoReceived" | "mapUpdated") => void;
  onClose: () => void;
}) {
  if (!entry) return null;
  const isPending = pending.has(entry.id);

  return (
    <Modal open onClose={onClose} className="max-w-2xl">
      <ModalHeader>
        <button
          type="button"
          onClick={onClose}
          className="absolute top-3 right-3 p-1 text-gray-400 hover:text-gray-600 rounded hover:bg-gray-100"
        >
          <X className="w-4 h-4" />
        </button>
        {entry.address ? (
          <div>
            <div className="font-medium text-gray-900">
              {entry.address}
              {entry.lateralId && (
                <span className="text-gray-500 ml-2 text-sm">{entry.lateralId}</span>
              )}
              {entry.branchId && (
                <span className="text-gray-500 ml-1 text-sm">{entry.branchId}</span>
              )}
            </div>
            <div className="text-xs text-gray-500 mt-0.5">{entry.segment}</div>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <span
              className={cn(
                "text-[10px] font-semibold px-1.5 py-0.5 rounded",
                pipeBadge(entry.pipe),
              )}
            >
              {pipeLabel(entry.pipe)}
            </span>
            <span className="font-medium text-gray-900">{entry.segment}</span>
          </div>
        )}
      </ModalHeader>
      <ModalBody className="space-y-4">
        {/* Entry details */}
        <div className="text-xs text-gray-500 flex flex-wrap gap-x-3 gap-y-1">
          <span className="font-mono">{entry.operatorInitials}</span>
          <span>{fmtDate(entry.date)}</span>
          {entry.distance != null && entry.distance > 0 && (
            <span className="font-semibold text-gray-700">
              {Math.round(entry.distance * 10) / 10}ft
            </span>
          )}
        </div>

        {entry.notes && (
          <p className="text-sm text-gray-600 italic bg-gray-50 rounded px-3 py-2">
            {"\u201C"}
            {entry.notes}
            {"\u201D"}
          </p>
        )}

        {/* Entry photos */}
        {entry.attachments.length > 0 && <PhotoStrip attachments={entry.attachments} />}

        {/* Submission maps — zoomable carousel for images, links for PDFs */}
        {entry.submissionMaps.length > 0 ? (
          <MapCarousel maps={entry.submissionMaps} />
        ) : (
          <div className="text-xs text-amber-600 bg-amber-50 rounded px-3 py-2">
            No map uploaded for this submission.
          </div>
        )}

        {/* Confirm buttons */}
        <div className="flex gap-3 pt-2 border-t border-gray-100">
          <button
            type="button"
            disabled={isPending}
            onClick={() => onToggle("videoReceived")}
            className={cn(
              "flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-sm font-medium transition-colors border",
              entry.videoReceivedAt
                ? "bg-green-50 text-green-700 border-green-300 hover:bg-green-100"
                : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50",
              isPending && "opacity-50",
            )}
          >
            <Video className="w-4 h-4" />
            {entry.videoReceivedAt ? (
              <>
                <Check className="w-4 h-4" /> Video confirmed
              </>
            ) : (
              "Confirm video"
            )}
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={() => onToggle("mapUpdated")}
            className={cn(
              "flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-md text-sm font-medium transition-colors border",
              entry.mapUpdatedAt
                ? "bg-green-50 text-green-700 border-green-300 hover:bg-green-100"
                : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50",
              isPending && "opacity-50",
            )}
          >
            <Map className="w-4 h-4" />
            {entry.mapUpdatedAt ? (
              <>
                <Check className="w-4 h-4" /> Map updated
              </>
            ) : (
              "Confirm map"
            )}
          </button>
        </div>
      </ModalBody>
    </Modal>
  );
}

// ============================================================================
// Zoomable Map Viewer
// ============================================================================

function MapCarousel({
  maps,
}: {
  maps: { id: number; filePath: string; fileName: string; fileType: FileType }[];
}) {
  const images = maps.filter((m) => m.fileType === "image");
  const pdfs = maps.filter((m) => m.fileType === "pdf");
  const [idx, setIdx] = useState(0);
  const current = images[idx];

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="text-[10px] font-semibold text-gray-500 uppercase tracking-wide">
          Submission Map{maps.length > 1 ? "s" : ""}
        </div>
        {images.length > 1 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIdx((i) => Math.max(0, i - 1))}
              disabled={idx === 0}
              className="w-6 h-6 rounded border border-gray-300 text-gray-600 text-xs flex items-center justify-center hover:bg-gray-50 disabled:opacity-30"
            >
              ‹
            </button>
            <span className="text-[10px] text-gray-500 tabular-nums">
              {idx + 1} of {images.length}
            </span>
            <button
              type="button"
              onClick={() => setIdx((i) => Math.min(images.length - 1, i + 1))}
              disabled={idx === images.length - 1}
              className="w-6 h-6 rounded border border-gray-300 text-gray-600 text-xs flex items-center justify-center hover:bg-gray-50 disabled:opacity-30"
            >
              ›
            </button>
          </div>
        )}
      </div>
      {current && (
        <ZoomableMap key={current.id} src={`/api/attachments/${current.id}?variant=opt`} />
      )}
      {pdfs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {pdfs.map((m) => (
            <a
              key={m.id}
              href={`/api/attachments/${m.id}`}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-blue-600 hover:underline flex items-center gap-1"
            >
              <Map className="w-3.5 h-3.5" />
              {m.fileName}
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function ZoomableMap({ src }: { src: string }) {
  const [zoom, setZoom] = useState(1);
  const containerRef = useRef<HTMLDivElement>(null);
  const isDragging = useRef(false);
  const dragStart = useRef({ x: 0, y: 0, scrollLeft: 0, scrollTop: 0 });

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    setZoom((z) => Math.min(5, Math.max(0.5, z - e.deltaY * 0.002)));
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    const el = containerRef.current;
    if (!el) return;
    isDragging.current = true;
    dragStart.current = {
      x: e.clientX,
      y: e.clientY,
      scrollLeft: el.scrollLeft,
      scrollTop: el.scrollTop,
    };
    el.style.cursor = "grabbing";
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging.current) return;
    const el = containerRef.current;
    if (!el) return;
    el.scrollLeft = dragStart.current.scrollLeft - (e.clientX - dragStart.current.x);
    el.scrollTop = dragStart.current.scrollTop - (e.clientY - dragStart.current.y);
  };

  const handleMouseUp = () => {
    isDragging.current = false;
    if (containerRef.current) containerRef.current.style.cursor = "grab";
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
          className="w-6 h-6 rounded border border-gray-300 text-gray-600 text-xs flex items-center justify-center hover:bg-gray-50"
        >
          −
        </button>
        <span className="text-[10px] text-gray-500 tabular-nums w-10 text-center">
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(5, z + 0.25))}
          className="w-6 h-6 rounded border border-gray-300 text-gray-600 text-xs flex items-center justify-center hover:bg-gray-50"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => setZoom(1)}
          className="text-[10px] text-gray-500 hover:text-gray-700 ml-1"
        >
          Reset
        </button>
      </div>
      <div
        ref={containerRef}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        className="overflow-auto rounded border border-gray-200 bg-gray-50 select-none"
        style={{ maxHeight: "400px", cursor: "grab" }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt="Submission map"
          draggable={false}
          style={{
            transform: `scale(${zoom})`,
            transformOrigin: "top left",
            display: "block",
          }}
        />
      </div>
    </div>
  );
}
