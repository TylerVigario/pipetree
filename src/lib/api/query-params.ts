/**
 * Server-only query-param parsers for API routes.
 *
 * Anything here may import from `@/lib/enum-metadata` / Prisma schema
 * types — kept out of `src/lib/validation.ts` so client components
 * pulling `parseId` or `isValidEmail` don't inherit Prisma enum
 * metadata in their bundle.
 */

import { PipeSystem } from "@/lib/enum-metadata";

/**
 * Parse a query-string value as a `PipeSystem` enum member. Returns
 * null for null/empty or unknown values; consumers treat null as
 * "no filter." Generic enough that a `parseEnum<T>` helper could
 * replace it once a second enum query param shows up — explicit
 * for now while there's exactly one.
 */
export function parsePipeSystem(value: string | null | undefined): PipeSystem | null {
  if (!value) return null;
  return (Object.values(PipeSystem) as string[]).includes(value) ? (value as PipeSystem) : null;
}
