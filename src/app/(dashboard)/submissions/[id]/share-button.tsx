"use client";

/**
 * Share-link mint + manage — header action on the submission page.
 * Available to anyone who can access the submission (owner /
 * collaborator / PM+; the API enforces the same gate server-side).
 *
 * The raw capability URL exists client-side exactly once, in the mint
 * response — it's absolutized against window.location and offered for
 * copy. After that only sanitized rows (no token) round-trip.
 */

import { useCallback, useState } from "react";
import { Link2, Copy, Check, Trash2 } from "lucide-react";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/modal";

interface ShareLinkRow {
  id: number;
  createdAt: string;
  /** null = indefinite (lives until revoked) */
  expiresAt: string | null;
  revokedAt: string | null;
  lastViewedAt: string | null;
  viewCount: number;
}

/** Expiry choices at mint. "" = the default: no expiry, revocation is
 *  the lifecycle. Explicit values are capped at 365 days server-side. */
const EXPIRY_OPTIONS = [
  { value: "", label: "Until revoked (default)" },
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
] as const;

interface ShareButtonProps {
  submissionId: number;
}

function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
}

export function ShareButton({ submissionId }: ShareButtonProps) {
  const [open, setOpen] = useState(false);
  const [links, setLinks] = useState<ShareLinkRow[] | null>(null);
  const [mintedUrl, setMintedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expiry, setExpiry] = useState<string>("");

  const refresh = useCallback(async () => {
    try {
      const res = await fetch(`/api/submissions/${submissionId}/share-links`);
      if (res.ok) setLinks((await res.json()) as ShareLinkRow[]);
    } catch {
      // list is best-effort; mint/revoke surface their own errors
    }
  }, [submissionId]);

  const mint = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/submissions/${submissionId}/share-links`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(expiry === "" ? {} : { expiresInDays: Number(expiry) }),
      });
      if (!res.ok) {
        setError("Could not create the link.");
        return;
      }
      const body = (await res.json()) as { path: string };
      setMintedUrl(`${window.location.origin}${body.path}`);
      setCopied(false);
      void refresh();
    } catch {
      setError("Could not create the link.");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!mintedUrl) return;
    try {
      await navigator.clipboard.writeText(mintedUrl);
      setCopied(true);
    } catch {
      // Clipboard denied — the URL stays visible for manual copy.
    }
  };

  const revoke = async (id: number) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/share-links/${id}`, { method: "DELETE" });
      if (!res.ok) {
        setError("Could not revoke the link.");
        return;
      }
      void refresh();
    } catch {
      setError("Could not revoke the link.");
    } finally {
      setBusy(false);
    }
  };

  const active = (links ?? []).filter(
    (l) => l.revokedAt === null && (l.expiresAt === null || new Date(l.expiresAt) > new Date()),
  );

  return (
    <>
      <button
        onClick={() => {
          setMintedUrl(null);
          setError(null);
          setOpen(true);
          void refresh();
        }}
        className="inline-flex items-center justify-center gap-1.5 p-2.5 sm:px-4 sm:py-2 rounded-md transition-colors min-h-11 sm:min-h-0 border border-gray-300 text-gray-400 hover:bg-gray-50 hover:text-gray-700"
        title="Share a read-only link"
      >
        <Link2 className="w-5 h-5 sm:w-4 sm:h-4" />
        <span className="hidden sm:inline">Share</span>
      </button>

      <Modal open={open} onClose={() => setOpen(false)}>
        <ModalHeader>Share this submission</ModalHeader>
        <ModalBody className="space-y-4">
          <p className="text-sm text-gray-600">
            Anyone with the link can view a read-only copy of this submission — entries, photos, and
            documents. Links work until revoked here, unless you pick an expiry.
          </p>

          {error && <div className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</div>}

          {mintedUrl ? (
            <div className="rounded-md border border-green-200 bg-green-50 p-3 space-y-2">
              <p className="text-xs font-medium text-green-800">
                Link created — copy it now; it won&apos;t be shown again.
              </p>
              <div className="flex items-center gap-2">
                <input
                  readOnly
                  value={mintedUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="min-w-0 flex-1 rounded border border-green-200 bg-white px-2 py-1.5 text-xs text-gray-800"
                />
                <button
                  onClick={() => void copy()}
                  className="inline-flex items-center gap-1 rounded-md border border-green-300 bg-white px-2.5 py-1.5 text-xs font-medium text-green-800 hover:bg-green-100"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => void mint()}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
              >
                <Link2 className="h-4 w-4" />
                {busy ? "Creating..." : "Create share link"}
              </button>
              <label className="flex items-center gap-1.5 text-xs text-gray-600">
                Expires
                <select
                  value={expiry}
                  onChange={(e) => setExpiry(e.target.value)}
                  className="rounded-md border border-gray-300 px-2 py-1.5 text-xs text-gray-800"
                >
                  {EXPIRY_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}

          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500">
              Active links
            </h3>
            {links === null ? (
              <p className="mt-2 text-sm text-gray-400">Loading…</p>
            ) : active.length === 0 ? (
              <p className="mt-2 text-sm text-gray-400">No active links.</p>
            ) : (
              <ul className="mt-2 divide-y divide-gray-100">
                {active.map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0 text-xs text-gray-600">
                      <span className="font-medium text-gray-800">
                        Created {formatDay(l.createdAt)}
                      </span>{" "}
                      · {l.expiresAt === null ? "no expiry" : `expires ${formatDay(l.expiresAt)}`} ·{" "}
                      {l.viewCount === 0
                        ? "never opened"
                        : `${l.viewCount} view${l.viewCount === 1 ? "" : "s"}${
                            l.lastViewedAt ? `, last ${formatDay(l.lastViewedAt)}` : ""
                          }`}
                    </div>
                    <button
                      onClick={() => void revoke(l.id)}
                      disabled={busy}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-gray-200 px-2 py-1 text-xs text-gray-500 hover:border-red-200 hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                      title="Revoke — the link stops working immediately"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </ModalBody>
      </Modal>
    </>
  );
}
