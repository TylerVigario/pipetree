/**
 * Response-contract primitive — the runtime half of "zod controls both
 * sides". Request schemas validate input; response schemas
 * serialize output.
 *
 * `respond(schema, data, init?)` is the single exit for a successful JSON
 * response. It runs the data through `schema` before sending, which:
 *
 *   - STRIPS the payload to exactly the declared contract (a `z.object`
 *     drops unknown keys by default) — killing the "echo the raw Prisma
 *     row" leak, where a column rename or an internal field silently
 *     becomes part of the wire shape. The wire contract stops being
 *     "whatever the row happens to hold."
 *   - THROWS (→ 500 here) when the serialized data doesn't satisfy the
 *     contract, so response drift fails loudly in dev and in CI rather
 *     than shipping a malformed body. The endpoint tests that exercise a
 *     route are the backstop: a serializer that drifts turns its 200 into
 *     a 500 and the test goes red.
 *
 * A parse failure here is a SERVER bug — we built a response that violates
 * our own declared contract — not a client error. It logs the zod issues
 * and returns an RFC-9457 500, never a 4xx (the caller did nothing wrong).
 *
 * Date fields declared as `z.date()` pass a `Date` through unchanged and
 * JSON-serialize to an ISO string, matching today's wire. Per-field
 * formatting (the work-day → `YYYY-MM-DD` flip, etc.) lands as a
 * transform on the response schema, in lockstep with its client readers.
 */

import { NextResponse } from "next/server";
import type { ZodType } from "zod";
import { apiError } from "@/lib/api-error";

// The generic ranges over the schema (`S extends ZodType`) rather than its
// output (`ZodType<T>`), so the response value is `z.output<S>` and a schema
// whose input differs from its output — i.e. a `.transform()`, the mechanism
// the date-formatting flip rides on — is accepted, not rejected.
export function respond<S extends ZodType>(
  schema: S,
  data: unknown,
  init?: ResponseInit,
): NextResponse {
  const result = schema.safeParse(data);
  if (!result.success) {
    console.error(
      "[contract] response failed its own schema — server bug, not a client error:",
      result.error.issues,
    );
    return apiError(500, "Internal Error", "Response did not match its contract.");
  }
  return NextResponse.json(result.data, init);
}
