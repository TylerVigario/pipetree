"use client";

import { useState } from "react";
import { Copy, Check, Trash2, Plus, KeyRound } from "lucide-react";
import { ConfirmModal } from "@/components/ui/modal";

interface Token {
  id: number;
  name: string;
  keyPrefix: string;
  lastUsedAt: Date | string | null;
  expiresAt: Date | string | null;
  active: boolean;
  createdAt: Date | string;
}

interface NewToken extends Token {
  rawToken: string;
}

function formatDate(val: Date | string | null) {
  if (!val) return "—";
  return new Date(val).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatDateTime(val: Date | string | null) {
  if (!val) return "Never";
  return new Date(val).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 px-2.5 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 transition-colors"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

export function ServiceTokensClient({ tokens: initialTokens }: { tokens: Token[] }) {
  const [tokens, setTokens] = useState<Token[]>(initialTokens);
  const [newToken, setNewToken] = useState<NewToken | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<number | null>(null);

  const handleCreate = async (e: React.SyntheticEvent<HTMLFormElement>) => {
    e.preventDefault();
    setCreating(true);
    setError(null);

    try {
      const res = await fetch("/api/service-tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), expiresAt: expiresAt || undefined }),
      });

      if (!res.ok) {
        const err = (await res.json()) as { detail?: string };
        setError(err.detail ?? "Failed to create token");
        setCreating(false);
        return;
      }

      const created = (await res.json()) as {
        id: number;
        name: string;
        keyPrefix: string;
        token: string;
        createdAt: string;
      };

      const token: NewToken = {
        id: created.id,
        name: created.name,
        keyPrefix: created.keyPrefix,
        rawToken: created.token,
        lastUsedAt: null,
        expiresAt: expiresAt || null,
        active: true,
        createdAt: created.createdAt,
      };

      setNewToken(token);
      setTokens((prev) => [token, ...prev]);
      setName("");
      setExpiresAt("");
      setShowForm(false);
    } catch {
      setError("Failed to create token");
    } finally {
      setCreating(false);
    }
  };

  const [pendingRevokeId, setPendingRevokeId] = useState<number | null>(null);

  const handleRevoke = async (id: number) => {
    setRevoking(id);

    try {
      await fetch(`/api/service-tokens/${id}`, { method: "DELETE" });
      setTokens((prev) => prev.map((t) => (t.id === id ? { ...t, active: false } : t)));
      if (newToken?.id === id) setNewToken(null);
    } catch {
      setError("Failed to revoke token");
    } finally {
      setRevoking(null);
    }
  };

  return (
    <div className="space-y-4">
      {error && <div className="rounded-md bg-red-50 p-3 text-sm text-red-700">{error}</div>}

      {/* New token reveal */}
      {newToken && (
        <div className="rounded-lg border border-green-300 bg-green-50 p-4 space-y-2">
          <div className="flex items-center gap-2 text-sm font-medium text-green-800">
            <KeyRound className="h-4 w-4" />
            Token created — copy it now, it won&apos;t be shown again
          </div>
          <div className="flex items-center gap-2">
            <code className="flex-1 rounded bg-white border border-green-200 px-3 py-2 text-xs font-mono text-gray-800 break-all">
              {newToken.rawToken}
            </code>
            <CopyButton text={newToken.rawToken} />
          </div>
          <button
            type="button"
            onClick={() => setNewToken(null)}
            className="text-xs text-green-700 hover:underline"
          >
            I&apos;ve saved it, dismiss
          </button>
        </div>
      )}

      {/* Create form */}
      {showForm ? (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="rounded-lg border border-gray-200 bg-white p-4 space-y-3"
        >
          <div className="text-sm font-medium text-gray-700">New Service Token</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">
                Name <span className="text-red-500">*</span>
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="Truck 1 PC"
                className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-500 mb-1">
                Expires (optional)
              </label>
              <input
                type="date"
                value={expiresAt}
                onChange={(e) => setExpiresAt(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
              />
            </div>
          </div>
          <div className="flex items-center gap-2 pt-1">
            <button
              type="submit"
              disabled={creating}
              className="rounded-md bg-[#1e3a5f] px-4 py-2 text-sm font-medium text-white hover:bg-[#2a4d7a] disabled:opacity-50 transition-colors"
            >
              {creating ? "Creating..." : "Create Token"}
            </button>
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
                setName("");
                setExpiresAt("");
              }}
              className="rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <button
          type="button"
          onClick={() => setShowForm(true)}
          className="inline-flex items-center gap-2 rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors"
        >
          <Plus className="h-4 w-4" />
          New Token
        </button>
      )}

      {/* Token list */}
      {tokens.length === 0 ? (
        <div className="rounded-lg border border-gray-200 bg-white p-8 text-center text-sm text-gray-500">
          No service tokens yet.
        </div>
      ) : (
        <div className="rounded-lg border border-gray-200 bg-white divide-y divide-gray-100">
          {tokens.map((token) => (
            <div
              key={token.id}
              className={`flex items-center gap-4 px-4 py-3 ${!token.active ? "opacity-50" : ""}`}
            >
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-gray-900">{token.name}</span>
                  {!token.active && (
                    <span className="inline-flex items-center rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-500">
                      Revoked
                    </span>
                  )}
                  {token.expiresAt && new Date(token.expiresAt) < new Date() && token.active && (
                    <span className="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-600">
                      Expired
                    </span>
                  )}
                </div>
                <div className="text-xs text-gray-500 mt-0.5 flex items-center gap-3">
                  <span className="font-mono">{token.keyPrefix}…</span>
                  <span>Created {formatDate(token.createdAt)}</span>
                  <span>Last used {formatDateTime(token.lastUsedAt)}</span>
                  {token.expiresAt && <span>Expires {formatDate(token.expiresAt)}</span>}
                </div>
              </div>
              {token.active && (
                <button
                  type="button"
                  onClick={() => setPendingRevokeId(token.id)}
                  disabled={revoking === token.id}
                  className="p-1.5 text-gray-400 hover:text-red-600 disabled:opacity-50 transition-colors shrink-0"
                  title="Revoke token"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <ConfirmModal
        open={pendingRevokeId !== null}
        onClose={() => setPendingRevokeId(null)}
        onConfirm={() => {
          const id = pendingRevokeId!;
          setPendingRevokeId(null);
          void handleRevoke(id);
        }}
        title="Revoke this token?"
        message="Any app using it will immediately lose access."
        confirmLabel="Revoke"
        variant="danger"
        loading={revoking !== null}
      />
    </div>
  );
}
