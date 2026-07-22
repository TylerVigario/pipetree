"use client";

/**
 * Client half of the public shared-submission view — the entry list
 * and attachment grids. Reuses the per-kind `*Summary` components
 * (data-pure, label-driven) with its OWN kind switch, per the
 * entry-summary convention that switches live in consumers.
 *
 * Every file URL here is share-scoped (`/api/share/{token}/…`) — the
 * session-authenticated `/api/attachments/…` routes are never
 * referenced from this surface. What renders: the log as submitted
 * (operator result codes included — they're the truthful record).
 * What never renders: qcStatus, PM actions, edit affordances.
 */

import { useMemo, useState } from "react";
import {
  AttachmentCategoryMeta,
  EntryTypeLabel,
  FileType,
  ResultCode,
  ResultCodeLabel,
  type AttachmentCategory,
} from "@/lib/enum-metadata";
import type { LoadedEntry } from "@/lib/submissions/entries/load";
import {
  MainlineInspectionSummary,
  LateralInspectionSummary,
  BranchInspectionSummary,
  CustomerAccessSummary,
  MainlineJettingRequestSummary,
  LateralJettingRequestSummary,
  BranchJettingRequestSummary,
  MainlineJettingSummary,
  LateralJettingSummary,
  BranchJettingSummary,
  LateralCleaningSummary,
  BranchCleaningSummary,
  LateralCleanoutRequestSummary,
  BranchCleanoutRequestSummary,
  LateralCleanoutInstallSummary,
  BranchCleanoutInstallSummary,
  TrafficControlRequestSummary,
  RepairRequestSummary,
  NoteSummary,
  AddressNoteSummary,
} from "@/app/(dashboard)/submissions/[id]/entry-summary";

/** Minimal attachment shape the share surface needs — a structural
 *  subset of both the submission-scope include and the entry-scope
 *  read shape, so one grid renders both. */
export interface SharedAttachment {
  id: number;
  category: AttachmentCategory;
  fileName: string;
  caption: string | null;
  fileType: FileType;
}

interface ShareViewProps {
  token: string;
  entries: LoadedEntry[];
  attachments: SharedAttachment[];
  timeZone: string;
}

function shareFileUrl(token: string, id: number, variant?: "opt" | "thumb"): string {
  const base = `/api/share/${token}/attachments/${id}`;
  return variant ? `${base}?variant=${variant}` : base;
}

const RESULT_CHIP_CLASS: Record<ResultCode, string> = {
  [ResultCode.success]: "bg-green-100 text-green-700",
  [ResultCode.questionable]: "bg-amber-100 text-amber-700",
  [ResultCode.unsuccessful]: "bg-red-100 text-red-700",
};

function EntrySummaryFor({ entry, timeZone }: { entry: LoadedEntry; timeZone: string }) {
  switch (entry.kind) {
    case "mainlineInspection":
      return <MainlineInspectionSummary entry={entry} />;
    case "lateralInspection":
      return <LateralInspectionSummary entry={entry} />;
    case "branchInspection":
      return <BranchInspectionSummary entry={entry} />;
    case "customerAccess":
      return <CustomerAccessSummary entry={entry} timeZone={timeZone} />;
    case "mainlineJettingRequest":
      return <MainlineJettingRequestSummary entry={entry} />;
    case "lateralJettingRequest":
      return <LateralJettingRequestSummary entry={entry} />;
    case "branchJettingRequest":
      return <BranchJettingRequestSummary entry={entry} />;
    case "mainlineJetting":
      return <MainlineJettingSummary entry={entry} />;
    case "lateralJetting":
      return <LateralJettingSummary entry={entry} />;
    case "branchJetting":
      return <BranchJettingSummary entry={entry} />;
    case "lateralCleaning":
      return <LateralCleaningSummary entry={entry} />;
    case "branchCleaning":
      return <BranchCleaningSummary entry={entry} />;
    case "lateralCleanoutRequest":
      return <LateralCleanoutRequestSummary entry={entry} />;
    case "branchCleanoutRequest":
      return <BranchCleanoutRequestSummary entry={entry} />;
    case "lateralCleanoutInstall":
      return <LateralCleanoutInstallSummary entry={entry} />;
    case "branchCleanoutInstall":
      return <BranchCleanoutInstallSummary entry={entry} />;
    case "trafficControlRequest":
      return <TrafficControlRequestSummary entry={entry} />;
    case "repairRequest":
      return <RepairRequestSummary entry={entry} />;
    case "note":
      return <NoteSummary entry={entry} />;
    case "addressNote":
      return <AddressNoteSummary entry={entry} />;
  }
}

/** Thumb grid + click-to-open-full-size. Images open the `opt`
 *  variant in a new tab (no MediaViewer — its URLs are session-
 *  scoped); PDFs link to the original. */
function AttachmentGrid({ token, files }: { token: string; files: SharedAttachment[] }) {
  if (files.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {files.map((f) =>
        f.fileType === FileType.image ? (
          <a
            key={f.id}
            href={shareFileUrl(token, f.id, "opt")}
            target="_blank"
            rel="noopener"
            title={f.caption ?? AttachmentCategoryMeta[f.category].label}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- share-scoped
                dynamic byte route; next/image optimization would proxy through
                the session-less optimizer and re-encode already-optimized
                variants for no gain */}
            <img
              src={shareFileUrl(token, f.id, "thumb")}
              alt={f.caption ?? AttachmentCategoryMeta[f.category].label}
              loading="lazy"
              className="h-20 w-20 rounded-md border border-gray-200 object-cover"
            />
          </a>
        ) : (
          <a
            key={f.id}
            href={shareFileUrl(token, f.id)}
            target="_blank"
            rel="noopener"
            className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-md border border-gray-200 bg-gray-50 p-1 text-center"
          >
            <span className="text-[10px] font-medium uppercase text-gray-500">
              {f.fileType === FileType.pdf ? "PDF" : "File"}
            </span>
            <span className="line-clamp-2 break-all text-[10px] text-gray-600">{f.fileName}</span>
          </a>
        ),
      )}
    </div>
  );
}

export function ShareView({ token, entries, attachments, timeZone }: ShareViewProps) {
  const [showAllPhotos, setShowAllPhotos] = useState(false);
  const totalEntryPhotos = useMemo(
    () => entries.reduce((n, e) => n + e.entry.attachments.length, 0),
    [entries],
  );

  return (
    <>
      {attachments.length > 0 && (
        <section className="bg-white rounded-lg border border-gray-200 p-4">
          <h2 className="text-sm font-semibold text-gray-900">Documents</h2>
          <AttachmentGrid token={token} files={attachments} />
        </section>
      )}

      <section className="bg-white rounded-lg border border-gray-200">
        <div className="flex items-center justify-between px-4 pt-4">
          <h2 className="text-sm font-semibold text-gray-900">
            Entries <span className="font-normal text-gray-400">({entries.length})</span>
          </h2>
          {totalEntryPhotos > 0 && (
            <button
              type="button"
              onClick={() => setShowAllPhotos((v) => !v)}
              className="text-xs text-blue-600 hover:underline"
            >
              {showAllPhotos ? "Hide photos" : `Show photos (${totalEntryPhotos})`}
            </button>
          )}
        </div>
        <ul className="mt-2 divide-y divide-gray-100">
          {entries.map((entry, idx) => (
            <li key={`${entry.kind}:${entry.entry.id}`} className="px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-gray-500">
                <span className="text-gray-400">{idx + 1}.</span>
                <span className="font-medium text-gray-600">
                  {EntryTypeLabel[entry.entry.entryType]}
                </span>
                {"resultCode" in entry && entry.resultCode != null && (
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${RESULT_CHIP_CLASS[entry.resultCode]}`}
                  >
                    {ResultCodeLabel[entry.resultCode]}
                  </span>
                )}
              </div>
              <div className="mt-1 text-sm text-gray-900">
                <EntrySummaryFor entry={entry} timeZone={timeZone} />
              </div>
              {entry.entry.notes && (
                <p className="mt-1 text-xs text-gray-600 whitespace-pre-wrap">
                  {entry.entry.notes}
                </p>
              )}
              {showAllPhotos && <AttachmentGrid token={token} files={entry.entry.attachments} />}
            </li>
          ))}
        </ul>
        {entries.length === 0 && (
          <p className="px-4 pb-4 text-sm text-gray-500">No entries recorded.</p>
        )}
      </section>
    </>
  );
}
