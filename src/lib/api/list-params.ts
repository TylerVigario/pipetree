/**
 * Shared list-endpoint plumbing for the conventions in
 * docs/platform/api-conventions.md (Pagination / Field selection /
 * Sorting). Every paginated list endpoint parses its request params
 * through these and wraps results with `paginated()`, so the request
 * and response shapes are identical everywhere.
 *
 * Pure functions over `URLSearchParams` + plain objects — no DB, no
 * request context — so they unit-test without a Postgres rig.
 */

import { z } from "zod";

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

export interface Pagination {
  limit: number;
  offset: number;
}

/**
 * Parse `limit` / `offset` per the doc: limit defaults to 25, clamps to
 * [1, 100]; offset defaults to 0, clamps to >= 0. Non-numeric or
 * out-of-range values fall back to the default rather than erroring —
 * a list endpoint should degrade to "first page" on a junk param, not
 * 400. (Malformed IDs in bodies/query still 400 elsewhere; pagination
 * is the deliberate exception because it's a presentation hint.)
 */
export function parsePagination(
  searchParams: URLSearchParams,
  opts: { defaultLimit?: number; maxLimit?: number } = {},
): Pagination {
  const defaultLimit = opts.defaultLimit ?? DEFAULT_LIMIT;
  const maxLimit = opts.maxLimit ?? MAX_LIMIT;

  const rawLimit = Number(searchParams.get("limit"));
  const limit =
    Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, maxLimit) : defaultLimit;

  const rawOffset = Number(searchParams.get("offset"));
  const offset = Number.isInteger(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

  return { limit, offset };
}

export interface SortSpec<F extends string> {
  field: F;
  direction: "asc" | "desc";
}

/**
 * Parse sorting per the doc's two accepted forms:
 *   - `sort=-date`           → { field: "date", direction: "desc" }
 *   - `sort=date&order=asc`  → { field: "date", direction: "asc" }
 * A leading `-` always wins over `order`. Unknown sort fields (not in
 * `allowed`) fall back to `fallback` so a junk `sort` can't 500 the
 * Prisma `orderBy`. `order` defaults to `desc` per the doc.
 */
export function parseSort<F extends string>(
  searchParams: URLSearchParams,
  allowed: readonly F[],
  fallback: SortSpec<F>,
): SortSpec<F> {
  const raw = searchParams.get("sort");
  if (!raw) return fallback;

  const descPrefixed = raw.startsWith("-");
  const name = descPrefixed ? raw.slice(1) : raw;
  if (!(allowed as readonly string[]).includes(name)) return fallback;

  const order = searchParams.get("order");
  const direction: "asc" | "desc" = descPrefixed
    ? "desc"
    : order === "asc" || order === "desc"
      ? order
      : "desc";

  return { field: name as F, direction };
}

/**
 * Parse the `fields` selection per the doc: comma-separated field
 * names intersected with `allowed`, always including `id`. Returns a
 * Prisma `select` object, or `undefined` when `fields` is absent (the
 * caller then returns its full default set). Unknown names are silently
 * ignored. An empty/all-unknown selection still yields `{ id: true }`
 * so the response always carries a stable identity.
 */
export function parseFields<F extends string>(
  searchParams: URLSearchParams,
  allowed: readonly F[],
): Record<string, true> | undefined {
  const raw = searchParams.get("fields");
  if (raw === null) return undefined;

  const requested = new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  );
  const allowedSet = new Set<string>(allowed as readonly string[]);

  const select: Record<string, true> = { id: true };
  for (const name of requested) {
    if (allowedSet.has(name)) select[name] = true;
  }
  return select;
}

export interface ListEnvelope<T> {
  data: T[];
  pagination: { total: number; limit: number; offset: number };
}

/** Wrap list results in the canonical `{ data, pagination }` envelope. */
export function paginated<T>(data: T[], page: Pagination & { total: number }): ListEnvelope<T> {
  return {
    data,
    pagination: { total: page.total, limit: page.limit, offset: page.offset },
  };
}

/**
 * Response-contract counterpart of `paginated()`: the `{ data, pagination }`
 * envelope around an item schema. One per list endpoint (built once from its
 * item contract), passed to `respond()`. Shared so every list response on the
 * wire is the same shape the doc promises.
 */
export function paginatedResponseSchema<T extends z.ZodType>(item: T) {
  return z.object({
    data: z.array(item),
    pagination: z.object({
      total: z.number().int(),
      limit: z.number().int(),
      offset: z.number().int(),
    }),
  });
}
