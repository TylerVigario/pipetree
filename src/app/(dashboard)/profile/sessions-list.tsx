"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";

export interface SessionRow {
  id: number;
  deviceLabel: string;
  ipAddress: string | null;
  createdAt: string;
  updatedAt: string;
  isCurrent: boolean;
}

interface SessionsListProps {
  sessions: SessionRow[];
}

export function SessionsList({ sessions }: SessionsListProps) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  async function handleRevoke(row: SessionRow) {
    setError(null);
    setPendingId(row.id);
    try {
      const res = await fetch(`/api/profile/sessions/${row.id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(data.detail ?? "Failed to sign out session");
      }
      if (row.isCurrent) {
        window.location.assign("/login?reason=session_expired");
        return;
      }
      startTransition(() => {
        router.refresh();
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to sign out session");
    } finally {
      setPendingId(null);
    }
  }

  return (
    <div className="bg-white p-6 rounded-lg border border-gray-200">
      <h3 className="text-lg font-medium text-gray-900 mb-1">Active Sessions</h3>
      <p className="text-sm text-gray-500 mb-4">
        Every device you&apos;re signed in on. Sign out any session you don&apos;t recognize.
      </p>

      {error && (
        <div className="mb-4 p-3 text-sm text-red-600 bg-red-50 rounded-md border border-red-200">
          {error}
        </div>
      )}

      <ul className="divide-y divide-gray-200">
        {sessions.map((s) => (
          <li key={s.id} className="py-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-gray-900">{s.deviceLabel}</span>
                  {s.isCurrent && (
                    <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 text-green-700 font-medium">
                      This device
                    </span>
                  )}
                </div>
                <div className="text-xs text-gray-500 mt-0.5">
                  Signed in {formatRelative(s.createdAt)} · Last active{" "}
                  {formatRelative(s.updatedAt)}
                  {s.ipAddress ? ` · ${s.ipAddress}` : ""}
                </div>
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void handleRevoke(s)}
                disabled={pendingId === s.id}
                className="self-end sm:self-auto"
              >
                {pendingId === s.id ? "Signing out..." : "Sign out"}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function formatRelative(isoDate: string): string {
  const then = new Date(isoDate).getTime();
  const now = Date.now();
  const diffMs = now - then;
  const diffMin = Math.floor(diffMs / 60_000);
  if (diffMin < 1) return "just now";
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} hr ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} day${diffDay === 1 ? "" : "s"} ago`;
  return new Date(isoDate).toLocaleDateString();
}
