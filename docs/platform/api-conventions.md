---
implementedBy:
  - src/lib/api-error.ts
  - src/lib/api/list-params.ts
  - src/lib/api/entry-routes.ts
  - src/lib/auth/api-auth.ts
  - src/lib/openapi.ts
stability: current
---

# API conventions

Standards for every API endpoint going forward. Existing endpoints
migrate incrementally — new endpoints follow these from day one.

## Error responses

RFC 9457 Problem Details. Every error response uses this shape — no
ad-hoc `{error: "..."}` bodies. Helpers in [`src/lib/api-error.ts`](../../src/lib/api-error.ts):
`unauthorized()`, `forbidden()`, `notFound(resource)`, `conflict(detail)`,
`badRequest(detail)`, `tooManyRequests(retryAfterSeconds)`, `zodError(parsed)`.

```json
{
  "type": "/errors/not-found",
  "title": "Not Found",
  "status": 404,
  "detail": "Submission not found."
}
```

Validation errors add a field-level array (the form-side
`formatApiError` helper in `submission-editor.tsx` reads it to render
"field: message" pairs):

```json
{
  "type": "/errors/validation",
  "title": "Validation Error",
  "status": 400,
  "detail": "Email is required.",
  "errors": [
    { "field": "email", "message": "Email is required." },
    { "field": "password", "message": "Must be at least 12 characters." }
  ]
}
```

### Canonical `type` URIs

The `type` field is a stable identifier API consumers can switch on.
The set in current use:

| `type` URI                | Status | Helper                     |
| ------------------------- | ------ | -------------------------- |
| `/errors/bad-request`     | 400    | `badRequest(detail)`       |
| `/errors/validation`      | 400    | `zodError(parsed)`         |
| `/errors/unauthorized`    | 401    | `unauthorized()`           |
| `/errors/forbidden`       | 403    | `forbidden()`              |
| `/errors/not-found`       | 404    | `notFound(resource)`       |
| `/errors/conflict`        | 409    | `conflict(detail)`         |
| `/errors/too-many-requests` | 429  | `tooManyRequests(seconds)` |

Routes can pass a custom `type` to `apiError(...)` for endpoint-specific
classes; default behavior derives the URI from the title (e.g. title
"Submission Locked" → type `/errors/submission-locked`). When introducing
a new class, prefer adding it to this table over inventing a URI silently.

## Pagination

All list endpoints that can grow unbounded use cursor-based or
offset pagination. The request and response shapes are the same
everywhere.

### Request

| Param    | Type    | Default | Description                    |
| -------- | ------- | ------- | ------------------------------ |
| `limit`  | integer | 25      | Items per page (max 100)       |
| `offset` | integer | 0       | Number of items to skip        |
| `sort`   | string  | varies  | Sort field (endpoint-specific) |
| `order`  | string  | `desc`  | `asc` or `desc`                |

A junk or out-of-range `limit` / `offset` (non-numeric, `limit<1`,
`limit>max`, negative `offset`) **degrades to the default / clamps**
rather than returning 400 — pagination is a presentation hint, and a
list should fall back to "first page" on a bad value, not error. (This
is the deliberate exception to the malformed-query-param-is-400 rule
under IDs below; ids identify a resource, pagination doesn't.) Shared
parsers live in [`src/lib/api/list-params.ts`](../../src/lib/api/list-params.ts).

### Response envelope

Every list endpoint wraps its results:

```json
{
  "data": [ ... ],
  "pagination": {
    "total": 142,
    "limit": 25,
    "offset": 0
  }
}
```

Single-resource GETs return the object directly — no envelope.

## Field selection

Endpoints support a `fields` query parameter to request specific
fields. This reduces payload size for callers that only need a
subset (e.g. the C# companion app populating a dropdown).

```text
GET /api/projects?fields=id,name,clientId
```

When `fields` is omitted, the endpoint returns its full default
set. When `fields` is provided, only those columns are selected
(plus `id` which is always included).

Implementation: the route maps the requested field names to a
Prisma `select` object. Unknown field names are silently ignored;
`id` is always included, so an all-unknown or empty `fields=` still
yields `{ id }` rather than an empty row.

**Carve-out — composite list endpoints.** `fields` applies to flat
resource lists (clients, trucks, users, projects). List endpoints whose
default shape is a composite with required nested relations — e.g.
`GET /api/submissions` always carries `project`, `truck`, and an entry
`_count` — return their full default shape and **do not** honor `fields`
(a Prisma `select` can't coexist with the relation `include` the shape
depends on). These endpoints still implement pagination + sort.

## Filtering

List endpoints accept filter params as query strings. Filter names
match the field names in the response:

```text
GET /api/submissions?status=draft&projectId=5
GET /api/projects?active=true&clientId=3
```

Boolean filters accept `true` / `false`. ID filters accept integers.
String filters are case-insensitive substring matches unless noted.

## Sorting

The `sort` param accepts a field name from the response. Prefix
with `-` for descending:

```text
GET /api/submissions?sort=-workDate
GET /api/projects?sort=name
```

Or use the explicit `order` param:

```text
GET /api/submissions?sort=workDate&order=desc
```

A leading `-` always wins over a conflicting `order`. An unrecognized
`sort` field (not in the endpoint's allow-list) **falls back to the
endpoint's default sort** rather than erroring — same presentation-hint
reasoning as pagination, and it keeps a junk `sort` from reaching Prisma
`orderBy` as a 500.

## Date and time

Three semantically distinct concepts, three Postgres types, three wire
formats. Each is the right tool for the concept it represents — see
[`src/lib/timezone.ts`](../../src/lib/timezone.ts) for the conversion
helpers used at every boundary.

| Concept            | Postgres   | Wire (JSON)                    | Example                      |
| ------------------ | ---------- | ------------------------------ | ---------------------------- |
| Exact moment       | TIMESTAMP  | ISO 8601 UTC string            | `"2026-04-12T18:30:00.000Z"` |
| Calendar day       | `@db.Date` | `YYYY-MM-DD` string            | `"2026-04-12"`               |
| Time of day        | `@db.Time(0)` | `HH:MM` (24-hr) string      | `"14:30"`                    |

**Exact moment** (TIMESTAMP) is a point on a universal timeline —
`createdAt`, `updatedAt`, audit row times, photo upload times. Stored
and transmitted in UTC; converted to the operator's local zone for
display only.

**Calendar day** (`@db.Date`) is a date with no time component —
`submission.workDate` is "the work day this log covers." Storing as
TIMESTAMP would force an arbitrary time-of-day and require TZ math
on every read; `DATE` has no time to misinterpret. Operator-local on
input (a truck submitting at 11pm Pacific Friday writes `2026-04-12`,
not Saturday's UTC equivalent). On the wire it round-trips via the
`calendarDay` helper (`src/lib/schemas/temporal.ts`) — never anchor a
calendar day to a wall-clock zone.

**Time of day** (`@db.Time(0)`) is a time with no date. No column
currently uses it — customer-access timing was reshaped to the
`attemptedAt` *instant* — but it remains the model's tool for a genuine
time-without-date field: the date would be implicit from the owning row
(duplicating it would be a sync hazard), and `TIME` is naturally TZ-naive.

**Display zone:** `lib/timezone.ts` exports `TIMEZONE`, the single operating
zone, read from the `APP_TIMEZONE` env var (an IANA name; defaults to
`America/Los_Angeles` for the reference deployment, validated at startup).
DST is handled automatically. Every display path for an *instant* runs through
`formatDate` / `formatTime` / `formatRelativeTime` / `getTodayString`; the work
day is a calendar day and uses the zone-free `formatCalendarDate` /
`toCalendarDateString` instead. Do not call `Date.toLocaleString` directly in
component code.

**Cutoff comparisons** (e.g. `isAfterCutoff` for late-detection)
operate in the operating zone on the work date — a "Friday 5pm cutoff" means
Friday 5pm local, not 5pm UTC. The helper handles DST.

## IDs

All IDs are integers (autoincrement). Returned as numbers in JSON,
accepted as numbers in request bodies, accepted as strings in URL
path segments and query params (coerced server-side).

**Malformed path-segment IDs return 404, not 400.** `parseId` failures
on path segments (e.g. `/api/submissions/abc`) collapse with
"resource doesn't exist" into a single 404 `notFound("<Resource>")`
response — the URL doesn't resolve to a resource either way, and
collapsing the two responses removes a signal attackers could use to
enumerate valid id ranges. Malformed IDs in **request bodies** or
**query params** stay as 400 `badRequest("Invalid <field>")` —
there the client genuinely typed a parseable input the server can't
make sense of, which is the actual 400 semantic.

## Auth

Two auth methods. Each endpoint's supported schemes are declared in its
code-defined OpenAPI operation ([`src/lib/openapi/`](../../src/lib/openapi/)),
which advertises `bearer` only where a guard deliberately admits service
tokens (`canSubmit` / `canAccess*` / the entry factory's
`policies.authenticated`):

| Method         | Header                          | Use case          | OpenAPI scheme |
| -------------- | ------------------------------- | ----------------- | -------------- |
| Session cookie | `better-auth.session_token`     | Web app (browser) | `session`      |
| Service token  | `Authorization: Bearer vst_...` | Companion apps    | `bearer`       |

Both are reconciled by `getApiContext(request)` from
[`src/lib/auth/api-auth.ts`](../../src/lib/auth/api-auth.ts), which
returns `{ source: "session" | "service_token", userId, role, tokenId }`.
Routes that need session-only behavior guard with
`if (ctx.source !== "session") return forbidden();` and reject token
callers with 403. PM actions (`accept`, `qc`, `verify` — there's no `elect`
endpoint; re-election is an emergent effect of Reject), user management,
settings, and destructive deletes are all session-only.

**Routes that accept service tokens** (the entire token-scoped surface):

- `POST /api/submissions` — companion app creates daily logs
- POST + DELETE on the three inspection types under
  `/api/submissions/{id}/{mainline,lateral,branch}-inspections` (the
  field-level PATCH is session-only, like every other entry edit)
- `POST /api/attachments/init` + `PUT /api/attachments/sessions/{uploadId}/{n}` + `POST /api/attachments/sessions/{uploadId}/complete` —
  companion app uploads attachments for entries / drafts it created

Everything else is session-only. See
[`service-tokens.md`](service-tokens.md) for issuance, revocation,
and the longer-term scope plan (currently bypass-everywhere on the
allowed routes; targeted scoping is a future migration).

## Request bodies

Validated with Zod. Schemas live in `src/lib/schemas/`. The OpenAPI spec is
generated from these schemas (`z.toJSONSchema`, no hand-written annotations)
and references them by name (`$ref: '#/components/schemas/...'`).

Rules:

- `Content-Type: application/json` for all JSON bodies
- `multipart/form-data` for file uploads
- Unknown fields are rejected (`additionalProperties: false` in
  most schemas, `.passthrough()` only on entry/draft bodies)

## Response content type

Always `application/json` except file-serving endpoints which
return the file's MIME type.

## Status codes

| Code | Meaning                                                |
| ---- | ------------------------------------------------------ |
| 200  | Success (read, update, action)                         |
| 201  | Created (new resource)                                 |
| 204  | Deleted (no body)                                      |
| 400  | Bad request / validation error                         |
| 401  | Not authenticated                                      |
| 403  | Insufficient permissions                               |
| 404  | Resource not found                                     |
| 409  | Conflict (duplicate, state violation)                  |
| 429  | Rate limited                                           |
| 500  | Internal error (logged server-side, generic to client) |

## File uploads

`multipart/form-data` only — never base64-in-JSON. The form field is
named `file`; sibling fields (e.g. `category`, `caption`, capture
metadata) ride alongside in the same FormData. MIME / extension
constants live in
[`src/lib/files/file-formats.ts`](../../src/lib/files/file-formats.ts).

| Allowed content type | Notes                                              |
| -------------------- | -------------------------------------------------- |
| `image/jpeg`         | Native                                             |
| `image/png`          | Native                                             |
| `image/webp`         | Native                                             |
| `image/heic` / `heif`| Auto-converted to JPEG server-side (sharp, q=95)   |
| `application/pdf`    | Submission map / JSA                               |

iPhone uploads sometimes send empty / `application/octet-stream` MIME;
`resolveFileMime(mime, fileName)` falls back to extension-based lookup.

No application-level size cap — the reverse proxy's body-size limit
is the ceiling. Routes don't enforce per-file or per-request size;
adding limits would be a future change tracked separately.

## Idempotency

POST retries are not generally safe — replaying the same request
double-creates. Two patterns make it safe per route:

1. **Draft finalize** — `POST /api/submissions/{id}/{type}` with
   `fromDraftId` soft-deletes the draft inside the create transaction. A
   retry of the same request gets **410 Gone** (the finalize tombstone —
   the draft's `removedAt` is set) instead of double-creating the entry;
   only a never-existed draft id 404s. The draft id IS the dedup key.
   Companion apps that go through the draft path get retry safety
   for free.
2. **PATCH operations** are naturally idempotent — replaying a PATCH
   with the same body produces the same final state (modulo
   concurrency; see below).

Routes without these guards (direct POST without `fromDraftId`,
non-PATCH state-changing endpoints) will double-apply on retry.
The truck companion app should prefer the draft-path POST whenever
network conditions are uncertain. Idempotency-Key header is not
implemented; if it becomes needed (e.g. a non-draft POST starts
seeing reliable retry traffic), add it then.

## Concurrency

Multi-device editing is supported on the submission editor: two
operators on the same submission see each other's changes via
polling, and the form does field-level optimistic locking with a
conflict modal. See
[`docs/entry/multi-device-editing.md`](../entry/multi-device-editing.md)
for the full polling cadence, conflict shape, and user-facing
resolution flow.

API-level: write endpoints don't use ETag / If-Match. The form's
optimistic update reconciles via the polled state. When two writes
race at the API layer, last-write-wins on the typed-child columns;
the audit log preserves both attempts so a PM can see the divergence
in history.

For derived state (pipe-tree, action items), reads are eventually
consistent — they recompute on every fetch from the current entry
table state. No cache invalidation needed because nothing's cached.

## Audit log

Every state-changing API write produces an `Event` row before
returning success. The `Event` table is canonical, append-only,
and polymorphic on `(targetType, targetId)`:

- `targetType = submission` for submission-level state changes
  (lock, unlock, archive, unarchive, submit, header edits, entries
  reordered) and the auto-lock CLI (`submissions:lock-overdue`).
- `targetType = submission_entry` for entry create / update /
  delete / PM accept / PM reject / PM video-received / PM
  map-updated.
- `targetType = attachment` for attachment upload / delete (one
  event per upload, collapsing the legacy double-write).

Entry hard-delete drops the row via `prisma.submissionEntry.delete()`
inside a transaction with `recordEvent({ action: submission_entry_deleted,
payload: { before } })`. `Event` has no FK back to `SubmissionEntry`, so
the deletion event's `payload.before` snapshot survives the entry's
deletion and IS the durable record of what existed.

Helper in [`src/lib/audit/record-event.ts`](../../src/lib/audit/record-event.ts):

```ts
await recordEvent({
  action,             // EventAction (constrained to RecordableAction)
  target,             // { type: EventTargetType, id: number }
  payload,            // shape per EventPayloadSchemas[action]
  ...currentContext(ctx),  // or ...systemContext() for CLI / background jobs
});
```

`currentContext(ctx)` resolves actor + request from the `ApiContext`
already in scope; `systemContext()` returns the all-null bundle for
non-request actors. Payload is type-narrowed by the action arg AND
validated at runtime via the per-action Zod schema — invalid shapes
fail at the call site. See [`audit.md`](audit.md) for the full
contract including the per-action payload schemas.

A route handler that returns 2xx without writing an audit row is a
bug. Read endpoints don't audit.

## CORS

Same-origin only. The Next.js dev server and production build serve
both the web app and the API on one origin; no CORS headers are
configured. The companion app makes server-to-server calls (no
browser involvement), so cross-origin restrictions don't apply.

## Naming

- URL paths are lowercase kebab-case: `/api/service-tokens`
- Path params are `{id}` (always `id`, resource clear from path)
- Query params are camelCase: `?projectId=5&operatorInitials=TV`
- Response fields are camelCase matching the Prisma model names
- Schemas are PascalCase: `CreateSubmission`, `PatchEntry`

## Versioning

No versioning for now. The API serves one client (web app) and
will serve one companion app. If breaking changes are needed,
they're coordinated directly. Version prefix (`/api/v2/...`) is
available as an escape hatch if the consumer count grows.
