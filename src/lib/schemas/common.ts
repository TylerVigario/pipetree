import { z } from "zod";
import { UserRole } from "@/lib/enum-metadata";

/** Email — mirrors the existing EMAIL_REGEX from validation.ts */
export const emailSchema = z
  .string()
  .trim()
  .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Invalid email format");

/** HH:MM 24-hour time */
export const timeFormatSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Invalid time format (HH:MM)");

/** Non-empty trimmed string */
export const requiredString = z.string().trim().min(1, "Required");

/** Trimmed string that uppercases (initials, state, AP code) */
export const uppercaseString = z
  .string()
  .trim()
  .min(1, "Required")
  .transform((v) => v.toUpperCase());

/** User role enum */
export const userRoleSchema = z.nativeEnum(UserRole);

/** Nullable FK id (for truckId, etc.) */
export const nullableId = z.number().int().positive().nullable();

/**
 * Compile-time proof a response schema's INPUT mirrors its Prisma payload —
 * mutual assignability (every column present, compatible type, both
 * directions). Used by response-contract schemas: a dropped column fails the
 * build, since `respond()`/zod would silently strip it at runtime rather than
 * error. Tolerant of representation differences that don't affect
 * assignability either way (e.g. `readonly`) — but NOT of an optional
 * property standing in for a required `T | undefined` one. Compare against
 * `z.input<schema>` so output transforms (e.g. date formatting) don't
 * break the proof. Usage:
 *   const _c: SameShape<z.input<typeof fooResponseSchema>, FooPayload> = true;
 */
export type SameShape<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
