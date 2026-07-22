"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  type EventAction,
  EventActionLabel,
  EventActionStyle,
  type EventActorSource,
  type EventTargetType,
  EventTargetType as EventTargetTypeEnum,
  type EntryType,
  EntryTypeLabel,
} from "@/lib/enum-metadata";
import { describeEventPayload, type AuditLookups } from "@/lib/audit/format-event";
import { PayloadView } from "@/components/audit/payload-view";
import { AuditFilters } from "./audit-filters";

/** One row from the admin audit feed. Mirrors the Event row plus a
 *  few pre-resolved display fields (actor, entry context, submission
 *  context) that the server batched on this request. */
export interface AuditFeedRow {
  id: string;
  action: EventAction;
  targetType: EventTargetType;
  targetId: number;
  actorSource: EventActorSource;
  payload: unknown;
  /** Pre-formatted recordedAt (e.g. "May 24, 3:42 PM"). The server
   *  formats once with the configured tz; the client doesn't take an
   *  Intl dependency. */
  recordedAt: string;
  timestamp: number;
  actorName: string;
  actorInitials: string;
  /** Entry context — populated when targetType === submission_entry
   *  AND the entry row still exists. */
  entryType: EntryType | null;
  entryLabel: string | null;
  entrySubmissionId: number | null;
  /** Submission context — populated when targetType === submission. */
  submissionProjectName: string | null;
}

export interface AuditActor {
  id: number;
  initials: string;
  name: string;
}

interface AuditClientProps {
  rows: AuditFeedRow[];
  lookups: AuditLookups;
  actors: AuditActor[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  maxPage: number;
}

export function AuditClient({
  rows,
  lookups,
  actors,
  totalCount,
  page,
  pageSize,
  totalPages,
  maxPage,
}: AuditClientProps) {
  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between flex-wrap gap-3">
        <h2 className="text-lg font-semibold text-gray-900">Audit Log</h2>
        <span className="text-sm text-gray-500">
          {totalCount.toLocaleString()} {totalCount === 1 ? "event" : "events"}
        </span>
      </div>

      <AuditFilters actors={actors} />

      <div className="bg-white rounded-lg shadow overflow-hidden">
        <div className="divide-y divide-gray-100">
          {rows.length === 0 ? (
            <div className="px-6 py-8 text-center text-sm text-gray-400">
              {totalCount === 0
                ? "No events match the current filters."
                : "No events on this page."}
            </div>
          ) : (
            rows.map((r) => <FeedRow key={r.id} row={r} lookups={lookups} />)
          )}
        </div>
      </div>

      {totalPages > 1 && (
        <Pagination
          page={page}
          pageSize={pageSize}
          totalCount={totalCount}
          totalPages={totalPages}
          maxPage={maxPage}
        />
      )}
    </div>
  );
}

function FeedRow({ row, lookups }: { row: AuditFeedRow; lookups: AuditLookups }) {
  const display = describeEventPayload(row.payload, row.action, lookups);
  return (
    <div className="px-4 sm:px-6 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span
              className={`text-xs px-1.5 py-0.5 rounded font-medium ${EventActionStyle[row.action]}`}
            >
              {EventActionLabel[row.action]}
            </span>
            {row.entryType && (
              <>
                <span className="text-xs text-blue-600">{EntryTypeLabel[row.entryType]}</span>
                {row.entryLabel && <span className="text-xs text-gray-500">{row.entryLabel}</span>}
              </>
            )}
            {row.targetType === EventTargetTypeEnum.submission && (
              <>
                <Link
                  href={`/submissions/${row.targetId}`}
                  className="text-xs text-gray-700 hover:text-[#1e3a5f]"
                >
                  Submission #{row.targetId}
                </Link>
                {row.submissionProjectName && (
                  <span className="text-xs text-gray-400">{row.submissionProjectName}</span>
                )}
              </>
            )}
            {row.targetType === EventTargetTypeEnum.attachment && (
              <span className="text-xs text-gray-500">Attachment #{row.targetId}</span>
            )}
          </div>
          <PayloadView display={display} className="mt-1.5" />
        </div>
        <div className="text-right shrink-0">
          <div className="text-xs text-gray-500">{row.recordedAt}</div>
          <div className="text-xs text-gray-400">
            <span className="font-mono font-bold">{row.actorInitials}</span>{" "}
            <span className="hidden sm:inline">{row.actorName}</span>
          </div>
          {row.entrySubmissionId != null && (
            <Link
              href={`/submissions/${row.entrySubmissionId}`}
              className="text-[10px] text-blue-500 hover:underline"
            >
              Sub #{row.entrySubmissionId}
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

function Pagination({
  page,
  pageSize,
  totalCount,
  totalPages,
  maxPage,
}: {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  maxPage: number;
}) {
  const firstRow = (page - 1) * pageSize + 1;
  const lastRow = Math.min(page * pageSize, totalCount);
  const isCapped = totalCount > maxPage * pageSize;
  return (
    <nav
      className="flex items-center justify-between flex-wrap gap-3"
      aria-label="Audit pagination"
    >
      <span className="text-xs text-gray-500">
        Showing {firstRow.toLocaleString()}–{lastRow.toLocaleString()} of{" "}
        {totalCount.toLocaleString()}
        {isCapped && (
          <span className="ml-2 text-amber-600">(capped at page {maxPage} — narrow filters)</span>
        )}
      </span>
      <div className="flex items-center gap-2">
        <PageLink page={page - 1} disabled={page <= 1}>
          ← Previous
        </PageLink>
        <span className="text-xs text-gray-600 px-2">
          Page {page} of {totalPages}
        </span>
        <PageLink page={page + 1} disabled={page >= totalPages}>
          Next →
        </PageLink>
      </div>
    </nav>
  );
}

function PageLink({
  page,
  disabled,
  children,
}: {
  page: number;
  disabled: boolean;
  children: React.ReactNode;
}) {
  const sp = useSearchParams();
  if (disabled) {
    return (
      <span className="px-3 py-1.5 text-xs rounded-md bg-gray-50 text-gray-300 cursor-default border border-gray-200">
        {children}
      </span>
    );
  }
  const next = new URLSearchParams(sp);
  next.set("page", String(page));
  return (
    <Link
      href={`/admin/audit?${next.toString()}`}
      className="px-3 py-1.5 text-xs rounded-md bg-white text-gray-700 border border-gray-300 hover:bg-gray-50"
    >
      {children}
    </Link>
  );
}
