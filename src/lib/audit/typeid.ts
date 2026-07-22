/**
 * TypeID generators for the audit subsystem.
 *
 * TypeID is the UUIDv7-based identifier format introduced by Jetify
 * (Stripe-style typed prefix on top of a k-sortable UUID). Each value
 * is `<prefix>_<26-char base32>` — fixed length, lexicographically
 * sortable by time, type-tagged at the prefix.
 *
 * The audit system uses two prefixes today:
 *   - `evt_` for `Event.id` (every audit row)
 *   - `req_` for `Event.requestId` (one per HTTP request, shared
 *     across all audit rows produced by that request)
 *
 * Spec + impls: https://github.com/jetify-com/typeid
 *
 * Keep prefix usage centralised here — if more typed IDs land
 * elsewhere in the codebase later, they'd get their own helper module,
 * not adopt these. This file is audit-scoped.
 */

import { typeidUnboxed } from "typeid-js";

/** Generate a new `evt_01h...` identifier for an audit `Event` row. */
export function newEventId(): string {
  return typeidUnboxed("evt");
}

/** Generate a new `req_01h...` identifier for the per-HTTP-request
 *  correlation id stamped on every audit `Event` produced by that
 *  request. The Next.js proxy in `src/proxy.ts` is the one place
 *  that generates these; the rest of the app reads the id from the
 *  `x-request-id` request header (via `getRequestContext`). */
export function newRequestId(): string {
  return typeidUnboxed("req");
}
