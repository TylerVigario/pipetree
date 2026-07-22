/**
 * Per-field optimistic locking primitive shared by every PATCH route
 * that backs the submission editor.
 *
 * Clients send a `patches` map alongside their write:
 *
 * ```json
 * {
 *   "patches": {
 *     "distance": { "from": 40,   "to": 42 },
 *     "notes":    { "from": null, "to": "clean run" }
 *   }
 * }
 * ```
 *
 * The server compares each `from` against the current row value
 * using deep equality. If every `from` matches, the patch applies
 * atomically. If any `from` mismatches, no fields are written and
 * a 409 returns the conflicting fields plus the server's current
 * row so the client can show a per-field resolution UI.
 *
 * See `docs/entry/multi-device-editing.md` for the full contract
 * (modal UX, polling-loop interaction, why we don't use updatedAt).
 */

import { z } from "zod";
import { NextResponse } from "next/server";
import type { ProblemDetails } from "@/lib/api-error";

export const patchEntrySchema = z.object({
  from: z.unknown(),
  to: z.unknown(),
});

export const patchesSchema = z.record(z.string(), patchEntrySchema);

export type FieldPatch = { from: unknown; to: unknown };
export type Patches = Record<string, FieldPatch>;

/** Reject patches that would write a non-sewer `pipeSystem` on kinds
 *  whose schemas pin it (the lateral/branch kinds — laterals are
 *  sewer-only). The patch primitive's `to` is deliberately
 *  unknown-typed (conflict detection + the DB govern most fields), so
 *  a pinned literal needs this explicit gate: the create schema's
 *  `z.literal(sewer)` doesn't cover the PATCH surface. */
export function refineSewerOnlyPipeSystem(patches: Patches, ctx: z.RefinementCtx): void {
  for (const [path, patch] of Object.entries(patches)) {
    if ((path === "pipeSystem" || path.endsWith(".pipeSystem")) && patch.to !== "sewer") {
      ctx.addIssue({
        code: "custom",
        // Rooted at the wire object: the invalid value lives at
        // patches[<key>], not at the root — zodError derives the
        // client-facing field from this path.
        path: ["patches", path],
        message: "pipeSystem is pinned to sewer on lateral/branch kinds",
      });
    }
  }
}

export interface FieldConflict {
  field: string;
  clientFrom: unknown;
  serverNow: unknown;
}

/**
 * Strict deep equality that distinguishes null/undefined and treats
 * arrays positionally. Matches what JSON round-trips guarantee — no
 * Date / Set / Map coercion, no Decimal handling. Callers are
 * expected to coerce DB-side types into JSON-comparable shapes
 * before invoking this (e.g. Prisma Decimal → number).
 */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  // Treat null and undefined as equivalent — JSON round-trips drop
  // undefined keys, so distinguishing them creates spurious conflicts.
  if (a == null && b == null) return true;
  if (a == null || b == null) return false;
  if (typeof a !== typeof b) return false;
  if (typeof a !== "object") return false;

  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (Array.isArray(b)) return false;

  const aObj = a as Record<string, unknown>;
  const bObj = b as Record<string, unknown>;
  const aKeys = Object.keys(aObj);
  const bKeys = Object.keys(bObj);
  if (aKeys.length !== bKeys.length) return false;
  for (const k of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(bObj, k)) return false;
    if (!deepEqual(aObj[k], bObj[k])) return false;
  }
  return true;
}

/**
 * Compare each patch's `from` against `current[field]`. Returns the
 * list of conflicts (empty if every `from` matches). Pure — does no
 * I/O and applies nothing.
 */
export function detectConflicts(
  patches: Patches,
  current: Record<string, unknown>,
): FieldConflict[] {
  const conflicts: FieldConflict[] = [];
  for (const [field, patch] of Object.entries(patches)) {
    if (!deepEqual(patch.from, current[field])) {
      conflicts.push({
        field,
        clientFrom: patch.from,
        serverNow: current[field],
      });
    }
  }
  return conflicts;
}

/**
 * Build the `to` map for direct assignment when no conflicts exist.
 * Use as: `await db.thing.update({ data: applyPatches(patches) })`.
 */
export function applyPatches(patches: Patches): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [field, patch] of Object.entries(patches)) {
    out[field] = patch.to;
  }
  return out;
}

/**
 * Client-side helper: given the last server-confirmed snapshot
 * (`baseline`) and the operator's current form state (`current`),
 * emit the field-level diff in the `Patches` shape the server
 * expects. Returns an empty object if nothing changed — callers
 * should skip the network round-trip in that case.
 *
 * Restricting `fields` lets callers limit the diff to a known
 * column set (entries have ~40 columns; the form may carry extra
 * keys the server doesn't accept).
 */
export function buildPatches(
  baseline: Record<string, unknown>,
  current: Record<string, unknown>,
  fields?: readonly string[],
): Patches {
  const keys = fields
    ? fields
    : Array.from(new Set([...Object.keys(baseline), ...Object.keys(current)]));
  const patches: Patches = {};
  for (const key of keys) {
    const from = baseline[key];
    const to = current[key];
    if (!deepEqual(from, to)) {
      patches[key] = { from: from ?? null, to: to ?? null };
    }
  }
  return patches;
}

interface FieldConflictResponse extends ProblemDetails {
  conflicts: FieldConflict[];
  current: Record<string, unknown>;
}

/**
 * Standard 409 body for field-level conflicts. Includes the full
 * server-current row so the client can populate its conflict modal
 * with both sides without a follow-up GET.
 */
export function fieldConflictResponse(
  conflicts: FieldConflict[],
  current: Record<string, unknown>,
): NextResponse<FieldConflictResponse> {
  return NextResponse.json(
    {
      type: "/errors/field-conflict",
      title: "Conflicting edits",
      status: 409,
      detail: `${conflicts.length} field${conflicts.length === 1 ? "" : "s"} changed since you started editing.`,
      conflicts,
      current,
    },
    { status: 409 },
  );
}
