/**
 * Pure, isomorphic Zod refinements + field schemas shared by BOTH the
 * server-side wire schemas (entries/<type>.ts) and the client-side form
 * schemas (the per-kind <Kind>Form schemas in the entry editor).
 *
 * Deliberately free of any server-only import (no Prisma, no
 * `resolveProperty`) so it is safe to pull into a client component
 * bundle. Only depends on `zod` + `@/lib/enum-metadata`. `entries/shared.ts`
 * re-exports everything here so existing server imports keep working.
 */

import { z } from "zod";
import {
  AccessOutcome,
  AccessPointType,
  AccessPointTypeMeta,
  ResultCode,
} from "@/lib/enum-metadata";

/** Zod for the per-row `building` qualifier on inspections + taps.
 *  `null` is the implicit default building for single-structure lots
 *  or unnamed defaults. Empty strings are coerced to null at the write
 *  boundary so downstream readers only ever see one shape. */
export const buildingFieldSchema = z
  .string()
  .nullable()
  .transform((v) => (v === "" ? null : v));

/** Reusable Zod refinement for the `(fromType, fromId, toType, toId)`
 *  access-point pair. Some types (M, F, PL) are singletons-per-context
 *  with no instance ID — `id` legitimately empty. Others (CO, B, CAP,
 *  EWZ) are numbered — `id` must be non-empty. Schemas declare
 *  `fromId/toId: z.string()` (no `.min`) and tack this refinement on
 *  via `.superRefine` so the rule is enforced without per-schema
 *  duplication. The form schemas reuse it so the client surfaces the
 *  same `fromId`/`toId` errors inline. */
// Types are nullable here because the FORM schemas reuse these on the
// operator-facing shape (where a type may be unpicked), and zod runs an
// object's `.superRefine` even when a field already failed. A null type
// means the "access point is required" error already fired — skip the
// ID-requirement check rather than dereferencing a null into the meta map.
// Wire schemas pass non-null types, so the guard is a no-op there.
export function refineAccessPointPair(
  val: {
    fromType: AccessPointType | null;
    fromId: string;
    toType: AccessPointType | null;
    toId: string;
  },
  ctx: z.RefinementCtx,
): void {
  if (
    val.fromType != null &&
    AccessPointTypeMeta[val.fromType].requiresId &&
    val.fromId.length === 0
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "ID required for this access point type",
      path: ["fromId"],
    });
  }
  if (val.toType != null && AccessPointTypeMeta[val.toType].requiresId && val.toId.length === 0) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "ID required for this access point type",
      path: ["toId"],
    });
  }
}

/** Same idea for traffic-control-request's single `(accessType, accessId)`. */
export function refineSingleAccessPoint(
  val: { accessType: AccessPointType | null; accessId: string },
  ctx: z.RefinementCtx,
): void {
  if (
    val.accessType != null &&
    AccessPointTypeMeta[val.accessType].requiresId &&
    val.accessId.length === 0
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "ID required for this access point type",
      path: ["accessId"],
    });
  }
}

/** Customer-access SCHEDULED outcome implies a follow-up appointment.
 *  When `outcome === AccessOutcome.scheduled`, the operator MUST
 *  capture the return time — that's the load-bearing field for the
 *  scheduled-return tag on the addresses tab. `contactName` and
 *  `contactPhone` stay optional because the operator may not have
 *  direct contact info (spoke through a door, posted notice, the
 *  resident didn't share name/number, etc.). */
export function refineScheduledAccess(
  val: {
    outcome: AccessOutcome;
    scheduledReturn: string | null;
  },
  ctx: z.RefinementCtx,
): void {
  if (val.outcome !== AccessOutcome.scheduled) return;
  if (val.scheduledReturn === null) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Scheduled return is required when outcome is Scheduled",
      path: ["scheduledReturn"],
    });
  }
}

/** A non-pass result requires notes — the operator owes a one-line
 *  "why." Shared by every result-bearing entry: inspections
 *  (questionable / unsuccessful) and jetting / cleaning resolutions
 *  (Maybe / Needs more — same `ResultCode` values, reframed labels).
 *  `notes` lives at the top of the wire body; `resultCode` lives nested
 *  in the typed child, so the create schemas pass both fields in via an
 *  inline `.superRefine` lambda. */
export function refineResultNotes(
  notes: string | null,
  resultCode: ResultCode,
  ctx: z.RefinementCtx,
): void {
  const requires = resultCode === ResultCode.questionable || resultCode === ResultCode.unsuccessful;
  if (requires && (notes === null || notes.trim().length === 0)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Notes are required when the result is questionable or unsuccessful",
      path: ["notes"],
    });
  }
}

// ============================================================================
// Operator wall-clock temporal fields (server-owns-the-zone contract)
// ============================================================================
//
// The operator enters civil time; the server resolves it to a stored instant
// in the operating zone (it owns APP_TIMEZONE), so the client never does zone
// math. These validators are the SSOT for the string formats — reused by both
// the customer-access wire schema AND its form schema so client validation
// matches the wire exactly.

/** `<input type="time">` value: `HH:mm`, 00:00–23:59. */
export const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
/** `<input type="datetime-local">` value: `YYYY-MM-DDTHH:mm`, no zone. */
export const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;

/** True if the date part of a `LOCAL_DATE_TIME` string is a real calendar day.
 *  The regex alone admits overflow (`2026-02-31`), which `Date` would silently
 *  roll forward into the next month — so a bare API caller could store an
 *  unintended instant. Round-trip the Y/M/D through `Date.UTC` (zone-agnostic
 *  for the date part) and require the parts survive unchanged. */
export function isRealLocalDateTime(value: string): boolean {
  const [year, month, day] = value.slice(0, 10).split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

/** Operator wall-clock attempt time (`HH:mm`). */
export const attemptTimeSchema = z.string().regex(TIME_OF_DAY, "Expected a HH:mm time of day");

/** Operator local date-time for a scheduled return — `YYYY-MM-DDTHH:mm` on a
 *  real calendar day, or null. */
export const scheduledReturnSchema = z
  .string()
  .regex(LOCAL_DATE_TIME, "Expected a YYYY-MM-DDTHH:mm local date-time")
  .refine(isRealLocalDateTime, "Not a real calendar date")
  .nullable();
