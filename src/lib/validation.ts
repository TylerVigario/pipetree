/**
 * Shared validation utilities.
 *
 * Client-safe — kept free of database/schema imports so client
 * components (e.g. user/email forms) can import `isValidEmail` without
 * dragging Prisma enum metadata into the client bundle. Server-only
 * query-param parsers that DO depend on enum-metadata live in
 * `src/lib/api/query-params.ts`.
 */

/**
 * Safely parse an ID string to number, returning null if invalid.
 * Accepts null/undefined input and returns null for those as well.
 */
export function parseId(id: string | null | undefined): number | null {
  if (!id) return null;
  if (!/^\d+$/.test(id)) return null;
  return parseInt(id, 10);
}

/** Basic email format regex */
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Validates an email string's format. Callers are expected to have
 * already checked for presence — email is required at the schema
 * level, so "should this field exist?" is answered by the caller
 * context (required on create, optional-pass-through on update),
 * not by this function accepting `null | undefined`.
 */
export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email);
}
