"use client";

/**
 * Per-field conflict resolution modal.
 *
 * Triggered when a draft / entry / submission PATCH returns 409
 * because another device wrote to one of the fields the operator
 * is editing. Shows every conflicting field side-by-side with a
 * radio pair (theirs / mine) defaulted to mine, plus footer
 * shortcuts to flip every row at once.
 *
 * No dismiss — the operator must Save to continue. A hard page
 * refresh is always the escape hatch. See docs/entry/multi-device-editing.md.
 */

import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/modal";
import type { FieldConflict } from "@/lib/submissions/patches";

export type ConflictPick = "theirs" | "mine";

interface ConflictModalProps {
  open: boolean;
  conflicts: FieldConflict[];
  /** Map field → human label. Falls back to the raw field key. */
  labels?: Record<string, string>;
  /** What the operator was trying to write (used to seed Mine column). */
  pendingPatches: Record<string, { from: unknown; to: unknown }>;
  onResolve: (picks: Record<string, ConflictPick>) => void;
}

function formatValue(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v === "" ? "—" : v;
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number") return String(v);
  return JSON.stringify(v);
}

export function ConflictModal({
  open,
  conflicts,
  labels,
  pendingPatches,
  onResolve,
}: ConflictModalProps) {
  // Default every field to "mine" — the operator is the active editor
  // and their attention is on their own work. Reseed during render
  // when the conflict set changes (React docs' canonical pattern for
  // resetting state when a prop changes — cheaper than useEffect and
  // avoids a flash of stale picks).
  const conflictKey = open ? conflicts.map((c) => c.field).join("|") : "";
  const [seededKey, setSeededKey] = useState<string>("");
  const [picks, setPicks] = useState<Record<string, ConflictPick>>({});
  if (seededKey !== conflictKey) {
    setSeededKey(conflictKey);
    const seed: Record<string, ConflictPick> = {};
    for (const c of conflicts) seed[c.field] = "mine";
    setPicks(seed);
  }

  const setOne = (field: string, side: ConflictPick) => {
    setPicks((prev) => ({ ...prev, [field]: side }));
  };

  const setAll = (side: ConflictPick) => {
    setPicks(Object.fromEntries(conflicts.map((c) => [c.field, side])));
  };

  return (
    <Modal open={open} onClose={() => undefined} className="max-w-lg">
      <ModalHeader>
        <span className="inline-flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-amber-600" />
          Conflicting edit
        </span>
      </ModalHeader>
      <ModalBody>
        <p className="text-sm text-gray-600">
          Another device updated{" "}
          {conflicts.length === 1 ? "this field" : `${conflicts.length} of these fields`} while you
          were editing. Pick which version wins for each.
        </p>

        <div className="space-y-3">
          {conflicts.map((c) => {
            const label = labels?.[c.field] ?? c.field;
            const mineValue = pendingPatches[c.field]?.to ?? c.clientFrom;
            const pick = picks[c.field] ?? "mine";
            return (
              <div key={c.field} className="rounded-md border border-gray-200 p-3 space-y-1.5">
                <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">
                  {label}
                </div>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name={`pick-${c.field}`}
                    checked={pick === "theirs"}
                    onChange={() => setOne(c.field, "theirs")}
                    className="mt-0.5"
                  />
                  <span className="flex-1 text-sm">
                    <span className="text-gray-500">Theirs:</span>{" "}
                    <span className="font-medium text-gray-900">{formatValue(c.serverNow)}</span>
                  </span>
                </label>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="radio"
                    name={`pick-${c.field}`}
                    checked={pick === "mine"}
                    onChange={() => setOne(c.field, "mine")}
                    className="mt-0.5"
                  />
                  <span className="flex-1 text-sm">
                    <span className="text-gray-500">Mine:</span>{" "}
                    <span className="font-medium text-gray-900">{formatValue(mineValue)}</span>
                  </span>
                </label>
              </div>
            );
          })}
        </div>
      </ModalBody>
      <ModalFooter className="justify-between">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setAll("theirs")}
            className="text-xs px-2 py-1 rounded border border-gray-300 hover:bg-gray-50"
          >
            Take all theirs
          </button>
          <button
            type="button"
            onClick={() => setAll("mine")}
            className="text-xs px-2 py-1 rounded border border-gray-300 hover:bg-gray-50"
          >
            Keep all mine
          </button>
        </div>
        <button
          type="button"
          onClick={() => onResolve(picks)}
          className="rounded-md bg-[#1e3a5f] px-4 py-2 text-sm font-medium text-white hover:bg-[#2a4d7a]"
        >
          Save selection
        </button>
      </ModalFooter>
    </Modal>
  );
}
