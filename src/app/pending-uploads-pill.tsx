"use client";

/**
 * Bottom-of-screen pill summarizing the upload queue. Renders nothing
 * when the queue is empty. When work is in flight, shows a count and
 * the average progress; expands on click to a per-item list with
 * progress bars and per-item retry/discard for failed rows.
 *
 * Mounted near the root of the app so the operator sees pending
 * uploads regardless of which tab/page they're on.
 *
 * See docs/platform/resumable-uploads.md "Failure visibility".
 */

import { useState } from "react";
import { CloudUpload, X, AlertTriangle } from "lucide-react";
import { cancel, kick } from "@/lib/uploads/queue";
import { useUploadStatus } from "@/lib/uploads/use-upload-status";
import { cn } from "@/lib/utils";

export function PendingUploadsPill() {
  const { activeCount, items } = useUploadStatus();
  const [expanded, setExpanded] = useState(false);

  if (activeCount === 0) return null;

  const failedCount = items.filter((i) => i.status === "failed").length;
  // Auth-parked rows aren't progressing — counting them in the
  // average would pin the headline at a stale percent for the whole
  // signed-out stretch. They get their own headline below.
  const authParkedCount = items.filter((i) => i.status === "pending_auth").length;
  const inFlight = items.filter((i) => i.status !== "failed" && i.status !== "pending_auth");
  const avgProgress =
    inFlight.length === 0 ? 0 : inFlight.reduce((sum, i) => sum + i.progress, 0) / inFlight.length;
  const avgPct = Math.round(avgProgress * 100);

  return (
    // On mobile the bottom nav sits at bottom-0 with h-16 +
    // safe-area-inset-bottom padding (see mobile-bottom-nav.tsx), so
    // the pill has to clear that height or it overlaps the middle nav
    // buttons and eats their taps. On lg+ the nav is `lg:hidden`, so
    // bottom-4 is the right baseline.
    <div
      className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] lg:bottom-4 left-1/2 z-40 -translate-x-1/2"
      role="status"
      aria-live="polite"
    >
      <div className="rounded-lg bg-[#1e3a5f] text-white shadow-lg overflow-hidden">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-3 px-4 py-2.5 text-sm font-medium hover:bg-[#2a4d7a] transition-colors w-full"
        >
          {failedCount > 0 || authParkedCount > 0 ? (
            <AlertTriangle className="h-4 w-4 text-amber-300" />
          ) : (
            <CloudUpload className="h-4 w-4" />
          )}
          <span>
            {failedCount > 0
              ? `${failedCount} upload${failedCount > 1 ? "s" : ""} failed`
              : authParkedCount > 0
                ? `Sign in to resume ${authParkedCount} upload${authParkedCount > 1 ? "s" : ""}`
                : `${activeCount} uploading… ${avgPct}%`}
          </span>
        </button>

        {expanded && (
          <ul className="border-t border-white/10 max-h-64 overflow-y-auto">
            {items.map((item) => (
              <li
                key={item.localId}
                className="flex items-center gap-3 px-4 py-2 text-xs border-b border-white/5 last:border-b-0"
              >
                <div className="flex-1 min-w-0">
                  <div className="truncate" title={item.fileName}>
                    {item.fileName}
                  </div>
                  <div className="mt-1 h-1 rounded bg-white/10 overflow-hidden">
                    <div
                      className={cn(
                        "h-full transition-all",
                        item.status === "failed" || item.status === "pending_auth"
                          ? "bg-amber-300"
                          : "bg-white",
                      )}
                      style={{ width: `${Math.round(item.progress * 100)}%` }}
                    />
                  </div>
                  {item.status === "failed" && item.error && (
                    <div className="mt-0.5 text-amber-300 truncate" title={item.error}>
                      {item.error}
                    </div>
                  )}
                  {item.status === "pending_auth" && (
                    <div className="mt-0.5 text-amber-300 truncate">
                      Session expired — resumes after sign-in
                    </div>
                  )}
                </div>
                {item.status === "failed" ? (
                  <button
                    type="button"
                    onClick={() => kick()}
                    className="rounded px-2 py-1 bg-white/10 hover:bg-white/20 text-[11px]"
                  >
                    Retry
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void cancel(item.localId)}
                  className="rounded p-1 hover:bg-white/10"
                  title="Discard"
                >
                  <X className="h-3 w-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
