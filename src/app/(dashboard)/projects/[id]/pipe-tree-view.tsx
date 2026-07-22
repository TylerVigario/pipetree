"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, AlertTriangle, CircleHelp, XCircle, ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { MediaViewer, type ViewerMedia } from "@/components/ui/media-viewer";
import { AttachmentThumb } from "@/components/ui/attachment-thumb";
import { formatAccessPointById } from "@/lib/access-points/access-points";
import {
  AccessPointType,
  AttachmentCategory,
  AttachmentCategoryMeta,
  Direction,
  QcStatus,
  ResultCode,
  ResultCodeLabel,
  type CaptureSource,
  type FileType,
} from "@/lib/enum-metadata";
import type {
  LateralStatus,
  BranchStatus,
  LateralSegment,
  BranchSegment,
} from "@/lib/infrastructure/pipe-tree";
import { providesEdge } from "@/lib/infrastructure/pipe-tree/helpers";

// =============================================================================
// Shared attachment shape — mirrors Attachment + ImageMetadata sidecar. Used
// by PhotoStrip and by the mainline/lateral/branch entry prop types below.
// =============================================================================

export interface PipeTreeAttachment {
  id: number;
  filePath: string;
  fileName: string;
  fileSize: number;
  caption: string | null;
  category: AttachmentCategory;
  /** kind code from FileType ("image" | "pdf" | "video" | ...) — drives
   *  thumb + viewer branching so non-image attachments render their
   *  icon backstop instead of 404'ing on `_thumb.jpg`. */
  fileType: FileType;
  // Capture metadata lives on the ImageMetadata sidecar relation since
  // the Attachment refactor; null for non-image attachments.
  imageMetadata: {
    latitude: number | null;
    longitude: number | null;
    gpsAccuracy: number | null;
    heading: number | null;
    headingAccuracy: number | null;
    pitch: number | null;
    capturedAt: Date | string;
    captureSource: CaptureSource;
  } | null;
}

// =============================================================================
// PhotoStrip — read-only thumbnail row for PM review surfaces
// =============================================================================

/**
 * A horizontal strip of photo thumbnails, grouped by category with a tiny
 * label above each group. PMs see these inline below entries in the
 * mainline + addresses tabs. Click a thumbnail → opens the viewer
 * with pinch-to-zoom, pan, and rotation.
 */
export function PhotoStrip({ attachments }: { attachments: PipeTreeAttachment[] }) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  // Build the flat MediaViewer list and the attachmentId → viewer-
  // index map. Images use the optimized JPEG variant; PDFs serve the
  // original. Unknown kinds are omitted from the viewer (their thumb
  // still renders an icon backstop via `AttachmentThumb`, but
  // clicking is a no-op until a kind branch is added here).
  const { viewerMedia, indexById } = useMemo(() => {
    const media: ViewerMedia[] = [];
    const indexById = new Map<number, number>();
    for (const f of attachments) {
      const label = AttachmentCategoryMeta[f.category]?.label ?? "Other";
      if (f.fileType === "image") {
        indexById.set(f.id, media.length);
        media.push({
          kind: "image",
          src: `/api/attachments/${f.id}?variant=opt`,
          alt: label,
          caption: f.caption,
          category: label,
          // imageMetadata is null for non-image attachments; only
          // populated for "image" kind which is what we're in here.
          metadata: f.imageMetadata
            ? {
                latitude: f.imageMetadata.latitude,
                longitude: f.imageMetadata.longitude,
                gpsAccuracy: f.imageMetadata.gpsAccuracy,
                heading: f.imageMetadata.heading,
                headingAccuracy: f.imageMetadata.headingAccuracy,
                pitch: f.imageMetadata.pitch,
                capturedAt: f.imageMetadata.capturedAt,
                captureSource: f.imageMetadata.captureSource,
              }
            : null,
        });
      } else if (f.fileType === "pdf") {
        indexById.set(f.id, media.length);
        media.push({
          kind: "pdf",
          src: `/api/attachments/${f.id}`,
          caption: f.caption ?? f.fileName,
          category: label,
        });
      }
    }
    return { viewerMedia: media, indexById };
  }, [attachments]);

  if (attachments.length === 0) return null;

  // Group by category label so the PM can see "USA marks" vs "Proposed
  // location" at a glance rather than a bare thumbnail row with no
  // context. Free-form photos (null category) bucket as "Other".
  const groups = new Map<string, typeof attachments>();
  for (const f of attachments) {
    const key = AttachmentCategoryMeta[f.category]?.label ?? "Other";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(f);
  }

  return (
    <>
      <div className="flex flex-wrap gap-3 text-xs">
        {Array.from(groups.entries()).map(([label, list]) => (
          <div key={label} className="space-y-0.5">
            <div className="text-[10px] text-gray-500 font-medium">{label}</div>
            <div className="flex gap-1">
              {list.map((f) => {
                const viewerIdx = indexById.get(f.id);
                return (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      if (viewerIdx != null) setViewerIndex(viewerIdx);
                    }}
                    disabled={viewerIdx == null}
                    className="block disabled:cursor-default"
                  >
                    <AttachmentThumb attachment={f} size={48} className="hover:border-[#1e3a5f]" />
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {viewerIndex !== null && (
        <MediaViewer
          media={viewerMedia}
          index={viewerIndex}
          onClose={() => setViewerIndex(null)}
          onIndexChange={setViewerIndex}
        />
      )}
    </>
  );
}

// =============================================================================
// PM action buttons — Accept (qcStatus → accepted) and Reject (qcStatus →
// rejected), per docs/pipe-tree/pm-review-process.md. Both PATCH a small
// endpoint and refresh the route. (There's no Elect action: election is
// query-time derivation — re-election is an emergent effect of Reject, the
// next non-rejected sibling winning automatically.)
// =============================================================================

function useEntryAction(endpoint: string, init?: { body?: unknown }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = (e: React.MouseEvent) => {
    e.stopPropagation();
    setError(null);
    startTransition(async () => {
      const res = await fetch(endpoint, {
        method: "PATCH",
        ...(init?.body !== undefined && {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(init.body),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { detail?: string };
        setError(body.detail ?? "Failed");
        return;
      }
      router.refresh();
    });
  };

  return { run, pending, error };
}

export function AcceptButton({ entryId, size = "sm" }: { entryId: number; size?: "sm" | "xs" }) {
  const { run, pending, error } = useEntryAction(`/api/entries/${entryId}/accept`);
  return (
    <button
      type="button"
      onClick={run}
      disabled={pending}
      className={cn(
        "font-semibold rounded border transition-colors shrink-0",
        "bg-yellow-50 text-yellow-800 border-yellow-300 hover:bg-yellow-100",
        "disabled:opacity-50",
        size === "xs" ? "text-[10px] px-1.5 py-0.5" : "text-xs px-2 py-0.5",
      )}
      title={error ?? "Accept this entry — PM override to count as passing"}
    >
      {pending ? "..." : error ? "Retry" : "Accept"}
    </button>
  );
}

export function RejectButton({ entryId, size = "sm" }: { entryId: number; size?: "sm" | "xs" }) {
  const { run, pending, error } = useEntryAction(`/api/entries/${entryId}/qc`, {
    body: { qcStatus: QcStatus.rejected },
  });
  const [confirming, setConfirming] = useState(false);

  // Two-tap guard: Reject excludes the entry from the pipe tree (the next
  // sibling elects, or the address can flip back to incomplete), so require a
  // confirm tap rather than firing on a single click. Auto-reset if the PM
  // doesn't follow through.
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 3500);
    return () => clearTimeout(t);
  }, [confirming]);

  const onClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    run(e);
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={pending}
      className={cn(
        "font-semibold rounded border transition-colors shrink-0",
        confirming
          ? "bg-red-600 text-white border-red-600 hover:bg-red-700"
          : "bg-red-50 text-red-700 border-red-300 hover:bg-red-100",
        "disabled:opacity-50",
        size === "xs" ? "text-[10px] px-1.5 py-0.5" : "text-xs px-2 py-0.5",
      )}
      title={
        error ??
        "Reject this entry — excludes it from the pipe tree; the next sibling run elects, or the address reopens"
      }
    >
      {pending ? "..." : error ? "Retry" : confirming ? "Confirm reject?" : "Reject"}
    </button>
  );
}

// ============================================================================
// Types
// ============================================================================

// ============================================================================
// Status helpers
// ============================================================================

const STATUS_ICONS = {
  success: { icon: Check, color: "text-green-600" },
  complete: { icon: Check, color: "text-green-600" },
  questionable: { icon: AlertTriangle, color: "text-yellow-600" },
  incomplete: { icon: AlertTriangle, color: "text-amber-600" },
  unsuccessful: { icon: XCircle, color: "text-red-500" },
  not_inspected: { icon: CircleHelp, color: "text-gray-400" },
  not_started: { icon: CircleHelp, color: "text-gray-400" },
} as const;

export function StatusDot({ status }: { status: string }) {
  const config = STATUS_ICONS[status as keyof typeof STATUS_ICONS] ?? STATUS_ICONS.not_started;
  const Icon = config.icon;
  return <Icon className={cn("w-3.5 h-3.5 shrink-0", config.color)} />;
}

// ============================================================================
// Component
// ============================================================================

/**
 * Display mainline entries.
 *
 * Every entry is rendered (elected + non-elected). Elected entries are
 * the canonical run for their directional segment-key. Non-elected
 * entries are dimmed and historical. Election is query-time (newest in
 * scope wins) with no Elect action; to change which run counts, the PM
 * Rejects the wrong one and the next non-rejected sibling elects
 * automatically.
 *
 * The longest distance per direction (forward / reversal) is computed
 * across all entries; if the elected entry isn't the longest, a
 * yellow warning surfaces the discrepancy on the elected row.
 */
export function MainlineEntries({
  entries,
  isPmPlus = false,
}: {
  entries: {
    id: number;
    submissionId: number;
    distance: number | null;
    resultCode: ResultCode | null;
    qcStatus: QcStatus | null;
    isContinuation: boolean;
    visualOnly: boolean;
    elected: boolean;
    direction: Direction | null;
    operatorName: string;
    notes: string | null;
    date: Date | string;
    attachments: PipeTreeAttachment[];
  }[];
  isPmPlus?: boolean;
}) {
  const sorted = [...entries].sort((a, b) => {
    if (a.elected !== b.elected) return a.elected ? -1 : 1;
    return new Date(b.date).getTime() - new Date(a.date).getTime();
  });

  return (
    <div className="space-y-1">
      {sorted.map((entry) => (
        <MainlineEntryRow key={entry.id} entry={entry} isPmPlus={isPmPlus} />
      ))}
    </div>
  );
}

function MainlineEntryRow({
  entry,
  isPmPlus,
}: {
  entry: {
    id: number;
    submissionId: number;
    distance: number | null;
    resultCode: ResultCode | null;
    qcStatus: QcStatus | null;
    isContinuation: boolean;
    visualOnly: boolean;
    elected: boolean;
    direction: Direction | null;
    operatorName: string;
    notes: string | null;
    date: Date | string;
    attachments: PipeTreeAttachment[];
  };
  isPmPlus: boolean;
}) {
  const accepted = entry.qcStatus === QcStatus.accepted;
  const isFail = !accepted && entry.resultCode === ResultCode.unsuccessful;
  const isReview = !accepted && entry.resultCode === ResultCode.questionable;

  return (
    <div
      className={cn(
        "px-3 py-1.5 rounded-md text-sm border",
        entry.elected
          ? isFail
            ? "bg-red-50/50 border-red-100"
            : isReview
              ? "bg-yellow-50/50 border-yellow-100"
              : "bg-green-50/50 border-green-100"
          : "bg-gray-50/50 border-transparent opacity-60",
      )}
    >
      <div className="flex items-center gap-3">
        {/* Result indicator */}
        <div
          className={cn(
            "w-1.5 h-8 rounded-full shrink-0",
            isFail ? "bg-red-400" : isReview ? "bg-yellow-400" : "bg-green-500",
          )}
        />

        {/* Main info */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            {entry.elected && (
              <span
                className="text-[10px] font-bold text-gray-700"
                title="Elected run for this segment direction"
              >
                ★
              </span>
            )}
            <span className="font-medium text-gray-900">{entry.distance}ft</span>
            {entry.direction != null && (
              <span className="text-xs text-gray-500">
                {entry.direction === Direction.upstream ? "Upstream" : "Downstream"}
              </span>
            )}
            {entry.isContinuation && (
              <span className="text-xs font-medium text-amber-600">Continuation</span>
            )}
            {entry.visualOnly && (
              <span
                className="inline-flex items-center rounded bg-amber-100 text-amber-700 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide"
                title="Surface-only inspection — no crawler or push camera was run. Distance measured (walk wheel); result and access points are operator judgment."
              >
                VISUAL
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <span>{formatEntryDate(entry.date)}</span>
            <span>·</span>
            <span className="font-mono">{entry.operatorName}</span>
            {entry.notes && (
              <>
                <span>·</span>
                <span className="truncate text-gray-400">{entry.notes}</span>
              </>
            )}
          </div>
        </div>

        {/* Result badge */}
        <span
          className={cn(
            "text-xs font-semibold px-2 py-0.5 rounded shrink-0",
            isFail
              ? "text-red-700 bg-red-100"
              : isReview
                ? "text-yellow-700 bg-yellow-100"
                : "text-green-700 bg-green-100",
          )}
        >
          {isFail ? "Fail" : isReview ? "Review" : "Pass"}
        </span>

        {/* PM actions — election is automated derivation (newest non-rejected
            wins per docs/pipe-tree/election.md), so re-elect is not a user
            action. PMs influence election by Accept/Reject/Edit per
            docs/pipe-tree/pm-review-process.md. */}
        {/* The pipe-tree query filters out qcStatus=rejected before election
            (the load-bearing topology filter — see election.md), so rejected
            runs never reach this row: Reject is one-way from here, and undo
            lives in the deferred Phase-2 review surface (a parallel query that
            renders rejected runs). Reject shows on any elected run that isn't
            already an unaccepted failure (those are effectively rejected). */}
        {isPmPlus && entry.elected && (isReview || isFail) && <AcceptButton entryId={entry.id} />}
        {isPmPlus && entry.elected && !isFail && <RejectButton entryId={entry.id} />}
        <a
          href={`/submissions/${entry.submissionId}`}
          className="text-xs text-[#1e3a5f] hover:underline ml-auto shrink-0"
        >
          View
        </a>
      </div>
      {entry.attachments.length > 0 && (
        <div className="mt-2 pl-4">
          <PhotoStrip attachments={entry.attachments} />
        </div>
      )}
    </div>
  );
}

/** Terminal types, in priority order. F (foundation) is the real
 * terminal; CAP is a physical end-of-pipe; PL is a fictitious scope
 * boundary. When deriveRoutes BFS finds multiple terminals, it picks
 * the highest-priority one as the "main route" target. */
const ROUTE_TERMINALS = new Set(["F", "PL", "CAP"]);
const TERMINAL_PRIORITY: Record<string, number> = { F: 3, CAP: 2, PL: 1 };

export function LateralDetail({
  lateral,
  isPmPlus = false,
}: {
  lateral: LateralStatus;
  isPmPlus?: boolean;
}) {
  const [showEntries, setShowEntries] = useState(false);
  // Segment groups hold the per-physical-segment verdict + grouped
  // entries. Flatten to per-entry rows for the route derivation and
  // the drilldown list.
  const segGroups = lateral.segments;
  const entries: LateralSegment[] = segGroups.flatMap((g) => g.entries);
  const { mainRoute, sideRoutes } = deriveRoutes(entries);
  const hasAnyQuestionable = segGroups.some((g) => g.status === "pending_review");
  const hasHistory = entries.some((s) => !s.elected);
  const totalRuns = entries.length;
  // Lateral-level + segment-level diagnostic kinds — surface the
  // first distinctive one as a red badge.
  const segmentDiagnosticKinds = segGroups.flatMap((g) => g.diagnostics.map((d) => d.kind));

  const hasDrilldown = entries.length > 0;

  // Latest elected success segment — for the summary line's
  // date/operator metadata. Gives PMs a temporal anchor ("this
  // was inspected on X") without needing to click into the entries
  // drilldown. Picks the most recent elected successful run across
  // the lateral.
  let latestSuccessDate: Date | string | null = null;
  let latestSuccessOperator: string | null = null;
  for (const s of entries) {
    if (!s.elected) continue;
    if (s.resultCode !== ResultCode.success) continue;
    const d = new Date(s.date);
    if (!latestSuccessDate || d > new Date(latestSuccessDate)) {
      latestSuccessDate = s.date;
      latestSuccessOperator = s.operatorName;
    }
  }

  return (
    <div className="pl-2">
      <div className="flex items-center gap-2 flex-wrap">
        <StatusDot status={lateral.status} />
        <button
          onClick={() => hasDrilldown && setShowEntries(!showEntries)}
          className={cn(
            "flex items-center gap-0.5 text-sm font-medium text-gray-800 transition-colors",
            hasDrilldown && "hover:text-[#1e3a5f]",
          )}
          title={
            hasDrilldown
              ? showEntries
                ? "Collapse entries"
                : "Show individual entries"
              : undefined
          }
        >
          {hasDrilldown ? (
            <ChevronDown
              className={cn(
                "w-3 h-3 text-gray-400 transition-transform",
                !showEntries && "-rotate-90",
              )}
            />
          ) : (
            <span className="w-3" />
          )}
          {lateral.lateralId}
        </button>
        {lateral.building && <span className="text-xs text-gray-400">({lateral.building})</span>}
        {mainRoute && <span className="text-xs text-gray-500">{mainRoute}</span>}
        {(() => {
          const successFt = entries
            .filter((s) => s.elected && s.resultCode === ResultCode.success)
            .reduce((sum, s) => sum + (s.distance ?? 0), 0);
          return successFt > 0 ? (
            <span className="text-xs text-gray-400">{Math.round(successFt * 10) / 10}ft</span>
          ) : null;
        })()}
        {latestSuccessDate && (
          <span className="text-[10px] text-gray-400">
            {latestSuccessOperator}
            {latestSuccessOperator && " · "}
            {formatEntryDate(latestSuccessDate)}
          </span>
        )}
        {isPmPlus && hasAnyQuestionable && (
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-yellow-50 text-yellow-800 border-yellow-300">
            review
          </span>
        )}
        {segmentDiagnosticKinds.includes("unpaired_continuation") && (
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-red-50 text-red-700 border-red-300">
            unpaired continuation
          </span>
        )}
        {segmentDiagnosticKinds.includes("all_attempts_failed") && (
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-red-50 text-red-700 border-red-300">
            all attempts failed
          </span>
        )}
        {isPmPlus && hasHistory && !hasAnyQuestionable && (
          <button
            type="button"
            onClick={() => setShowEntries(!showEntries)}
            className="text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-gray-50 text-gray-600 border-gray-300 hover:bg-gray-100"
            title="This lateral has historical runs that didn't elect — click to review them"
          >
            {totalRuns} runs
          </button>
        )}
      </div>

      {/* Three sections at same level: side lines, branches */}
      {(() => {
        const sides = sideRoutes.filter((sr) => sr.status !== "fail");
        const hasSections = sides.length > 0;
        if (!hasSections) return null;
        return (
          <div className="ml-6 mt-1.5 space-y-2 text-xs">
            {/* Side lines */}
            {sides.length > 0 && (
              <div>
                <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-0.5">
                  Side lines
                </div>
                {sides.map((sr, i) => (
                  <div key={i} className="flex items-center gap-1.5 py-0.5">
                    {sr.status === "complete" ? (
                      <Check className="w-3 h-3 text-green-500 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
                    )}
                    <span className="text-gray-500">{sr.route}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      })()}

      {/* Individual entries (toggle) */}
      {showEntries && entries.length > 0 && (
        <div className="ml-5 mt-1 pt-1 border-t border-gray-200 space-y-0.5">
          <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-1">Entries</div>
          {entries
            .filter((s) => s.resultCode !== ResultCode.unsuccessful)
            .map((seg) => (
              <EntryRow key={seg.id} seg={seg} isPmPlus={isPmPlus} />
            ))}
          <FailedEntries
            segs={entries.filter((s) => s.resultCode === ResultCode.unsuccessful)}
            branchSegs={[]}
            isPmPlus={isPmPlus}
          />
        </div>
      )}
    </div>
  );
}

function EntryRow({
  seg,
  isPmPlus,
  prefix,
}: {
  seg: {
    id: number;
    fromType: AccessPointType;
    fromId: string;
    toType: AccessPointType;
    toId: string;
    distance: number | null;
    resultCode: ResultCode | null;
    qcStatus: QcStatus | null;
    isContinuation: boolean;
    visualOnly: boolean;
    elected: boolean;
    notes: string | null;
    operatorName: string;
    date: Date | string;
    attachments: PipeTreeAttachment[];
  };
  isPmPlus: boolean;
  prefix?: string;
}) {
  const accepted = seg.qcStatus === QcStatus.accepted;
  const isQuestionable = !accepted && seg.resultCode === ResultCode.questionable;
  const isUnsuccessful = !accepted && seg.resultCode === ResultCode.unsuccessful;

  return (
    <div
      className={cn(
        "text-xs rounded border px-2.5 py-2",
        seg.elected ? "border-gray-200 bg-white" : "border-gray-100 bg-gray-50/50 opacity-60",
      )}
    >
      <div
        className={cn(
          "flex items-center gap-2 flex-wrap",
          seg.elected ? "text-gray-700" : "text-gray-400",
        )}
      >
        {seg.elected && (
          <span className="text-[10px] font-bold text-gray-500" title="Elected run">
            ★
          </span>
        )}
        {prefix && <span className="font-mono text-gray-400">{prefix}</span>}
        <span className="font-medium">
          {formatAccessPointById(seg.fromType, seg.fromId)} →{" "}
          {formatAccessPointById(seg.toType, seg.toId)}
        </span>
        {seg.distance != null && <span>{seg.distance}ft</span>}
        {seg.isContinuation && <span className="text-amber-600">(continuation)</span>}
        {seg.visualOnly && (
          <span
            className="inline-flex items-center rounded bg-amber-100 text-amber-700 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide"
            title="Surface-only inspection — no crawler or push camera was run. Distance measured (walk wheel); result and access points are operator judgment."
          >
            VISUAL
          </span>
        )}
        {seg.resultCode != null && (
          <span
            className={cn(
              "font-medium",
              accepted || seg.resultCode === ResultCode.success
                ? "text-green-600"
                : isQuestionable
                  ? "text-yellow-600"
                  : "text-red-500",
            )}
          >
            {ResultCodeLabel[seg.resultCode]}
          </span>
        )}
        {seg.operatorName && (
          <span className="text-[10px] text-gray-400">
            {seg.operatorName}
            {seg.date && ` · ${formatEntryDate(seg.date)}`}
          </span>
        )}
        {isPmPlus && seg.elected && (isQuestionable || isUnsuccessful) && (
          <AcceptButton entryId={seg.id} size="xs" />
        )}
        {isPmPlus && seg.elected && !isUnsuccessful && <RejectButton entryId={seg.id} size="xs" />}
        {"submissionId" in seg && (
          <a
            href={`/submissions/${(seg as { submissionId: number }).submissionId}`}
            className="text-[10px] text-[#1e3a5f] hover:underline ml-auto shrink-0"
          >
            View
          </a>
        )}
      </div>
      {seg.notes && (
        <div
          className={cn(
            "mt-1.5 pl-5 text-[11px] italic leading-snug",
            isQuestionable ? "text-yellow-700" : "text-gray-500",
          )}
        >
          &ldquo;{seg.notes}&rdquo;
        </div>
      )}
      {seg.attachments.length > 0 && (
        <div className="mt-1.5 pl-4">
          <PhotoStrip attachments={seg.attachments} />
        </div>
      )}
    </div>
  );
}

function formatEntryDate(d: Date | string): string {
  // `d` is a work date — a calendar day (the `@db.Date` value arrives as UTC
  // midnight). Format in UTC so it shows as itself; an operating-zone render
  // would shift a UTC-midnight value to the previous day.
  return new Date(d).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });
}

/**
 * Derive the main route (M → terminal) and side routes from segments.
 *
 * 1. Build adjacency graph from all segments
 * 2. BFS from M to find the path to the nearest terminal → main route
 * 3. Everything else → side routes (each as its own arrow chain)
 */
interface SideRoute {
  route: string;
  status: "complete" | "incomplete" | "fail";
  notes?: string | null;
}

function BranchFailedRoutes({ fails }: { fails: SideRoute[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ml-6 mt-0.5">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="text-[10px] text-gray-400 hover:text-gray-600 uppercase tracking-wide"
      >
        {fails.length} failed attempt{fails.length === 1 ? "" : "s"}
        {open ? " ▾" : " ▸"}
      </button>
      {open && (
        <div className="space-y-0.5 mt-0.5">
          {fails.map((sr, i) => (
            <div key={i} className="flex items-center gap-1.5 py-0.5">
              <XCircle className="w-3 h-3 text-red-400 shrink-0" />
              <span className="text-red-400 line-through">{sr.route}</span>
              {sr.notes && <span className="text-gray-400 ml-1">— {sr.notes}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

type EntryRowSeg = Parameters<typeof EntryRow>[0]["seg"];

function FailedEntries({
  segs,
  branchSegs,
  isPmPlus,
}: {
  segs: EntryRowSeg[];
  branchSegs: (EntryRowSeg & { _branchId: string })[];
  isPmPlus: boolean;
}) {
  const [open, setOpen] = useState(false);
  const count = segs.length + branchSegs.length;
  if (count === 0) return null;
  return (
    <div className="mt-1 pt-1 border-t border-gray-100">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="text-[10px] text-gray-400 hover:text-gray-600 uppercase tracking-wide"
      >
        {count} failed attempt{count === 1 ? "" : "s"}
        {open ? " ▾" : " ▸"}
      </button>
      {open && (
        <div className="space-y-0.5 mt-0.5">
          {segs.map((seg) => (
            <EntryRow key={seg.id} seg={seg} isPmPlus={isPmPlus} />
          ))}
          {branchSegs.map((seg) => (
            <EntryRow
              key={seg.id}
              seg={seg}
              isPmPlus={isPmPlus}
              prefix={`${seg._branchId} \u00B7`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function BranchDetail({
  branchId,
  building,
  branch,
  parentLateral,
  source,
  crossAddress,
  isPmPlus = false,
}: {
  branchId: string;
  building: string | null;
  branch: BranchStatus;
  parentLateral: string;
  source: "local" | "inbound" | "unlinked";
  crossAddress: string | null;
  isPmPlus?: boolean;
}) {
  const [showEntries, setShowEntries] = useState(false);
  const segGroups = branch.segments;
  const entries: BranchSegment[] = segGroups.flatMap((g) => g.entries);
  const { mainRoute, sideRoutes } = deriveRoutes(entries, "B");
  const hasDrilldown = entries.length > 0;
  const totalRuns = entries.length;
  const hasAnyQuestionable = segGroups.some((g) => g.status === "pending_review");
  const segmentDiagnosticKinds = segGroups.flatMap((g) => g.diagnostics.map((d) => d.kind));

  let latestSuccessDate: Date | string | null = null;
  let latestSuccessOperator: string | null = null;
  for (const s of entries) {
    if (!s.elected || s.resultCode !== ResultCode.success) continue;
    const d = new Date(s.date);
    if (!latestSuccessDate || d > new Date(latestSuccessDate)) {
      latestSuccessDate = s.date;
      latestSuccessOperator = s.operatorName;
    }
  }

  const sides = sideRoutes.filter((sr) => sr.status !== "fail");
  const fails = sideRoutes.filter((sr) => sr.status === "fail");

  return (
    <div className="pl-2">
      <div className="flex items-center gap-2 flex-wrap">
        <StatusDot status={branch.status} />
        <button
          onClick={() => hasDrilldown && setShowEntries(!showEntries)}
          className={cn(
            "flex items-center gap-0.5 text-sm font-medium text-gray-800 transition-colors",
            hasDrilldown && "hover:text-[#1e3a5f]",
          )}
          title={
            hasDrilldown
              ? showEntries
                ? "Collapse entries"
                : "Show individual entries"
              : undefined
          }
        >
          {hasDrilldown ? (
            <ChevronDown
              className={cn(
                "w-3 h-3 text-gray-400 transition-transform",
                !showEntries && "-rotate-90",
              )}
            />
          ) : (
            <span className="w-3" />
          )}
          {branchId}
        </button>
        {building && <span className="text-xs text-gray-400">({building})</span>}
        {mainRoute && <span className="text-xs text-gray-500">{mainRoute}</span>}
        {branch.totalDistance > 0 && (
          <span className="text-xs text-gray-400">
            {Math.round(branch.totalDistance * 10) / 10}ft
          </span>
        )}
        {latestSuccessDate && (
          <span className="text-[10px] text-gray-400">
            {latestSuccessOperator}
            {latestSuccessOperator && " · "}
            {formatEntryDate(latestSuccessDate)}
          </span>
        )}
        <span className="text-[10px] text-gray-400">
          {source === "inbound" ? `← ${crossAddress} ${parentLateral}` : parentLateral}
        </span>
        {source === "unlinked" && (
          <span className="text-[10px] font-semibold px-1 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200">
            unlinked
          </span>
        )}
        {isPmPlus && hasAnyQuestionable && (
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-yellow-50 text-yellow-800 border-yellow-300">
            review
          </span>
        )}
        {segmentDiagnosticKinds.includes("unpaired_continuation") && (
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-red-50 text-red-700 border-red-300">
            unpaired continuation
          </span>
        )}
        {segmentDiagnosticKinds.includes("all_attempts_failed") && (
          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-red-50 text-red-700 border-red-300">
            all attempts failed
          </span>
        )}
        {isPmPlus && !hasAnyQuestionable && totalRuns > 1 && (
          <button
            type="button"
            onClick={() => setShowEntries(!showEntries)}
            className="text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-gray-50 text-gray-600 border-gray-300 hover:bg-gray-100"
          >
            {totalRuns} runs
          </button>
        )}
      </div>

      {/* Side lines */}
      {sides.length > 0 && (
        <div className="ml-6 mt-1.5 space-y-0.5 text-xs">
          {sides.map((sr, i) => (
            <div key={i} className="flex items-center gap-1.5 py-0.5">
              {sr.status === "complete" ? (
                <Check className="w-3 h-3 text-green-500 shrink-0" />
              ) : (
                <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />
              )}
              <span className="text-gray-500">{sr.route}</span>
            </div>
          ))}
        </div>
      )}

      {/* Entries drilldown */}
      {showEntries && entries.length > 0 && (
        <div className="ml-5 mt-1 pt-1 border-t border-gray-200 space-y-0.5">
          <div className="text-[10px] text-gray-400 uppercase tracking-wide mb-1">Entries</div>
          {entries
            .filter((s) => s.resultCode !== ResultCode.unsuccessful)
            .map((seg) => (
              <EntryRow key={seg.id} seg={seg} isPmPlus={isPmPlus} />
            ))}
          <FailedEntries
            segs={entries.filter((s) => s.resultCode === ResultCode.unsuccessful)}
            branchSegs={[]}
            isPmPlus={isPmPlus}
          />
        </div>
      )}

      {/* Failed route attempts */}
      {fails.length > 0 && !mainRoute && <BranchFailedRoutes fails={fails} />}
    </div>
  );
}

interface RouteSegment {
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
  resultCode: ResultCode | null;
  qcStatus: QcStatus | null;
  isContinuation: boolean;
  elected: boolean;
  notes: string | null;
  createdAt: Date;
}

function deriveRoutes(
  segments: RouteSegment[],
  startType: string = "M",
): {
  mainRoute: string | null;
  sideRoutes: SideRoute[];
} {
  if (segments.length === 0) return { mainRoute: null, sideRoutes: [] };

  // Segments that can render as fail routes — operator-unsuccessful entries
  // that didn't contribute an edge
  const failed = segments.filter((s) => s.resultCode === ResultCode.unsuccessful);

  // Build adjacency graph from segments that provide an edge per continuation-pairing.md.
  // Track the newest createdAt per edge for recency-aware path selection.
  const adj = new Map<string, Set<string>>();
  const edgeFreshness = new Map<string, number>(); // "a|b" → newest createdAt ms
  const addEdge = (a: string, b: string, freshness: number) => {
    if (!a || !b || a === b) return;
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
    const key1 = `${a}|${b}`;
    const key2 = `${b}|${a}`;
    edgeFreshness.set(key1, Math.max(edgeFreshness.get(key1) ?? 0, freshness));
    edgeFreshness.set(key2, Math.max(edgeFreshness.get(key2) ?? 0, freshness));
  };

  for (const seg of segments) {
    if (!providesEdge(seg, segments)) continue;
    const from = formatAccessPointById(seg.fromType, seg.fromId);
    const to = formatAccessPointById(seg.toType, seg.toId);
    addEdge(from, to, new Date(seg.createdAt).getTime());
  }

  // Find the start node — exact match or prefix match (e.g. "B" matches "B 1")
  const start = adj.has(startType)
    ? startType
    : (Array.from(adj.keys()).find((k) => k.split(" ")[0] === startType) ?? null);

  if (!start) {
    const result: SideRoute[] = [];
    for (const seg of failed) {
      const from = formatAccessPointById(seg.fromType, seg.fromId);
      const to = formatAccessPointById(seg.toType, seg.toId);
      result.push({ route: `${from} → ${to}`, status: "fail", notes: seg.notes });
    }
    return { mainRoute: null, sideRoutes: result };
  }

  // Main route — weighted DFS from source over all edges.
  const main = findBestPath(start, adj, edgeFreshness, new Set());
  const mainPath = main?.path ?? null;
  const mainTerminal = main?.terminal ?? null;
  const mainRoute = mainPath ? mainPath.join(" → ") : null;

  // Mark main-path edges as claimed so side lines don't re-discover them.
  const claimedEdges = new Set<string>();
  if (mainPath) {
    for (let i = 0; i < mainPath.length - 1; i++) {
      claimedEdges.add(`${mainPath[i]}|${mainPath[i + 1]}`);
      claimedEdges.add(`${mainPath[i + 1]}|${mainPath[i]}`);
    }
  }

  // ---------------------------------------------------------------
  // Side lines — recursive weighted pathfinding. From each branch
  // point (starting with main-route nodes), run the same weighted
  // DFS over the unclaimed subgraph. Each discovered side line's
  // interior nodes become new branch points. Continue until no
  // unclaimed edges remain reachable.
  //
  // See docs/pipe-tree/addresses-topology-completeness.md "Side lines".
  // ---------------------------------------------------------------
  const sideRoutes: SideRoute[] = [];
  const branchPointSet = new Set<string>(mainPath ?? []);
  const branchPointQueue: string[] = [...(mainPath ?? [])];

  while (branchPointQueue.length > 0) {
    const bp = branchPointQueue.shift()!;

    // Keep finding side lines from this branch point until none remain.
    // A single branch point can have multiple divergent children.
    while (true) {
      const neighbors = adj.get(bp);
      if (!neighbors) break;
      const hasUnclaimed = Array.from(neighbors).some((n) => !claimedEdges.has(`${bp}|${n}`));
      if (!hasUnclaimed) break;

      const side = findBestPath(bp, adj, edgeFreshness, claimedEdges);
      if (!side || side.path.length < 2) break;

      // Mark all edges in this side line as claimed.
      for (let i = 0; i < side.path.length - 1; i++) {
        claimedEdges.add(`${side.path[i]}|${side.path[i + 1]}`);
        claimedEdges.add(`${side.path[i + 1]}|${side.path[i]}`);
      }

      // Classify:
      //   - Same terminal as main → alternative run through same pipe, hide.
      //   - Source-to-terminal shortcut (single edge from start to any
      //     terminal when main has a more detailed path) → historical
      //     noise, hide.
      const isAlternativeToMain = side.terminal !== null && side.terminal === mainTerminal;
      const isSupersededShortcut =
        side.path.length === 2 &&
        bp === start &&
        side.terminal !== null &&
        mainPath !== null &&
        mainPath.length > 2;

      if (!isAlternativeToMain && !isSupersededShortcut) {
        sideRoutes.push({
          route: side.path.join(" → "),
          status: side.terminal !== null ? ("complete" as const) : ("incomplete" as const),
        });
      }

      // Intermediate + terminal nodes of this side line become new
      // branch points — they may host their own side lines.
      for (let i = 1; i < side.path.length; i++) {
        const node = side.path[i];
        if (!branchPointSet.has(node)) {
          branchPointSet.add(node);
          branchPointQueue.push(node);
        }
      }
    }
  }

  // Broken chains — disconnected fragments not reachable from the
  // main source. Walk any remaining unclaimed edges as standalone
  // chains rooted at whatever node the fragment starts from.
  for (const [node, neighbors] of adj) {
    for (const next of neighbors) {
      if (claimedEdges.has(`${node}|${next}`)) continue;
      const chain = findBestPath(node, adj, edgeFreshness, claimedEdges);
      if (!chain || chain.path.length < 2) continue;
      for (let i = 0; i < chain.path.length - 1; i++) {
        claimedEdges.add(`${chain.path[i]}|${chain.path[i + 1]}`);
        claimedEdges.add(`${chain.path[i + 1]}|${chain.path[i]}`);
      }
      sideRoutes.push({
        route: chain.path.join(" → "),
        status: chain.terminal !== null ? ("complete" as const) : ("incomplete" as const),
      });
    }
  }

  // Failed entries render as explicit fail routes.
  for (const seg of failed) {
    const from = formatAccessPointById(seg.fromType, seg.fromId);
    const to = formatAccessPointById(seg.toType, seg.toId);
    sideRoutes.push({ route: `${from} → ${to}`, status: "fail" });
  }

  return { mainRoute, sideRoutes };
}

/**
 * Weighted pathfinding primitive. Enumerates all simple paths from
 * `start` over the subgraph of unclaimed edges, returning the best
 * path by terminal priority (F > CAP > PL) then recency (newest
 * minimum-edge timestamp) then length. When no terminal is reachable,
 * returns the longest reachable path so the PM sees how far the
 * inspection got.
 *
 * Shared by main route and side line derivation — same weighting,
 * different subgraphs (side lines run over unclaimed edges only).
 */
function findBestPath(
  start: string,
  adj: Map<string, Set<string>>,
  edgeFreshness: Map<string, number>,
  claimedEdges: Set<string>,
): { path: string[]; terminal: string | null } | null {
  const allPaths: { path: string[]; terminal: string; minFreshness: number }[] = [];

  const dfs = (node: string, path: string[], visited: Set<string>, minF: number) => {
    if (path.length > 1) {
      const type = node.split(" ")[0];
      if (ROUTE_TERMINALS.has(type)) {
        allPaths.push({ path: [...path], terminal: type, minFreshness: minF });
        // Don't return — a longer path through this terminal might exist
      }
    }
    const neighbors = adj.get(node);
    if (!neighbors) return;
    for (const next of neighbors) {
      if (visited.has(next)) continue;
      if (claimedEdges.has(`${node}|${next}`)) continue;
      visited.add(next);
      const ef = edgeFreshness.get(`${node}|${next}`) ?? 0;
      dfs(next, [...path, next], visited, Math.min(minF, ef));
      visited.delete(next);
    }
  };

  dfs(start, [start], new Set([start]), Infinity);

  if (allPaths.length > 0) {
    allPaths.sort((a, b) => {
      const priA = TERMINAL_PRIORITY[a.terminal] ?? 0;
      const priB = TERMINAL_PRIORITY[b.terminal] ?? 0;
      if (priA !== priB) return priB - priA; // highest terminal priority first
      if (a.minFreshness !== b.minFreshness) return b.minFreshness - a.minFreshness; // freshest first
      return a.path.length - b.path.length; // shortest as tiebreak
    });
    return { path: allPaths[0].path, terminal: allPaths[0].terminal };
  }

  // No terminal reachable — find the longest reachable path so the
  // PM sees how far the crew got.
  let longest: string[] = [start];
  const queue: string[][] = [[start]];
  const seen = new Set([start]);
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (path.length > longest.length) longest = path;
    const tail = path[path.length - 1];
    const neighbors = adj.get(tail);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (seen.has(next)) continue;
      if (claimedEdges.has(`${tail}|${next}`)) continue;
      seen.add(next);
      queue.push([...path, next]);
    }
  }

  if (longest.length > 1) return { path: longest, terminal: null };
  return null;
}
