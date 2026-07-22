---
implementedBy:
  - src/lib/auth/api-auth.ts
  - src/lib/auth/guards.ts
  - src/app/api/service-tokens/route.ts
  - src/app/(dashboard)/admin/service-tokens/
  - prisma/schema.prisma
stability: target
---

# Service Tokens — Machine Identity for Truck Workstations

**Status:** the `/api/ingest/*` surface and `ServiceToken.scopes` column described below are planned, not built. The current state is the bypass-everywhere model in the table below; this doc describes the intended replacement.

Target-state spec for machine-level API credentials. The concrete
near-term consumer is the Windows C# companion app running on each
truck's rack-mounted workstation alongside the CCTV inspection
software — it watches file changes, resolves the operator by name
fields in the inspection output, and POSTs draft submissions +
inspection entries to the Next.js API.

This doc covers the token model, scope taxonomy, ingest endpoints,
operator resolution, audit trail, and hard invariants that apply
regardless of scope. For the broader auth picture see
[`auth.md`](auth.md).

## Rules

1. **Tokens are machines, not people.** One token represents one
   physical workstation (typically "Truck 3"). Operator identity
   is derived from data inside each inspection, not from the
   token. Any operator can walk up to any truck.
2. **Tokens are scoped, not privileged.** A token can call only
   the endpoints its scopes whitelist. There is no "admin token"
   and no role bypass — the current behavior where service tokens
   silently satisfy `isAdmin` / `isPmPlus` is the bug this spec
   closes.
3. **Tokens are write-only where possible.** The companion ingests
   observations; it does not consume them. Read access is granted
   sparingly, only for the lookups the companion needs to
   disambiguate input (project list, operator list).
4. **Tokens never finalize, never PM.** Regardless of scope, no
   token can submit a draft, accept a questionable, elect a
   run, or touch a locked submission. Finalization is a human
   decision.
5. **Every token action is audited.** Audit rows carry both the
   `tokenId` (who authenticated) and the resolved `userId` (whose
   data this is). A compromised token is traceable even after
   the fact.

## Current state

| Piece                               | Exists | Gap                                                                          |
| ----------------------------------- | ------ | ---------------------------------------------------------------------------- |
| `ServiceToken` model                | ✓      | No `scope` column; tokens are all-or-nothing                                 |
| Bearer token auth in `api-auth.ts`  | ✓      | Returns `role: "service"` which silently satisfies every role guard          |
| Admin UI for create/revoke          | ✓      | No scope selector, no capability preview                                     |
| `resolveOperatorByInitials` helper  | ✓      | Keyed on `initials` only; no conflict handling for repeats                   |
| Explicit session-gate on PM actions | ✓      | Only accept/elect/qc reject tokens; everything else trusts                   |
| Audit log source field              | ✗      | Actions by tokens look identical to actions by users in the log              |
| Rate limiting on ingest endpoints   | ✗      | No per-token throttle                                                        |
| Ingest endpoints for the companion  | ✗      | `/api/submissions/*` is shared with the browser client; no dedicated surface |

## Token model

```prisma
model ServiceToken {
  id          Int       @id @default(autoincrement())
  name        String    // "Truck 3 Workstation"
  keyHash     String    @unique
  keyPrefix   String
  scopes      String[]  // NEW — array of scope strings from the taxonomy below
  lastUsedAt  DateTime?
  expiresAt   DateTime?
  active      Boolean   @default(true)
  createdAt   DateTime  @default(now())

  @@index([keyPrefix])
}
```

`scopes` is a string array rather than a lookup FK to keep scope
definition in application code — adding a new scope is a constant
change plus an audit-migration of existing tokens, not a migration
plus a seed.

## Scope taxonomy

Short, flat, verb-first. Start narrow — expansion is cheaper than
revocation.

| Scope                      | Allows                                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| `ingest:submission:create` | `POST /api/ingest/submissions` — upsert a draft submission for (operator, project, date)       |
| `ingest:entry:create`      | `POST /api/ingest/entries` — append an inspection entry to an existing draft                   |
| `ingest:photo:upload`      | `POST /api/ingest/photos` — attach a photo to an existing draft entry                          |
| `read:project:active`      | `GET /api/ingest/projects` — list active projects (id + name) for filename matching            |
| `read:operator:active`     | `GET /api/ingest/operators` — list active operators (id + name + initials) for name resolution |

Starter profile for the C# companion is all five scopes. The split
exists so a narrower future consumer (say, a jetting truck uploader
that doesn't need to match operators) can run with just
`ingest:submission:create` + `ingest:entry:create`.

Scopes are **additive and unordered**. A token is authorized for a
call iff every scope the endpoint requires is present in the
token's `scopes` array. No hierarchy, no inheritance, no
`ingest:*` wildcard — wildcards invite the bypass bug we just
closed.

## Ingest endpoints

Dedicated surface under `/api/ingest/` so the companion's traffic
is isolated from the browser client's surface. Isolation means
rate limiting, schema changes, and deprecation decisions can be
made independently per consumer.

### `POST /api/ingest/submissions` → `{ submissionId, draftId }`

Body:

```json
{
  "operatorName": "Tyler Vigario",
  "operatorInitials": "TV",
  "projectId": 42,
  "date": "2026-04-11"
}
```

Behavior: resolve operator (see "Operator resolution"), upsert
draft submission for `(userId, projectId, date)`. If a draft
already exists, return its id — the companion posts the same
request many times per day and idempotency is a hard requirement.
Never creates anything in `submitted` or `locked` status. Rejects
if the resolved user doesn't have `canSubmit`.

### `POST /api/ingest/entries` → `{ entryId }`

Body: same shape as the existing entry form, with a `draftId`
instead of a draft resolution step. Creates an inspection entry
in draft status. Runs `applyElection` like the session path.

### `POST /api/ingest/photos` → `{ fileId }`

Multipart upload, `entryId` in the form. Shares the existing
`saveImageUpload` pipeline so variant generation is uniform. Only
accepts photos attached to draft entries owned by operators the
token is allowed to act on (in practice: any active operator).

### `GET /api/ingest/projects` → `[{ id, name }, …]`

Active projects only. No completion data, no pace, no serialized
addresses — the companion doesn't need them and shipping them
would widen the blast radius on token compromise.

### `GET /api/ingest/operators` → `[{ id, name, initials }, …]`

Active operators only. Returns `name` + `initials` so the
companion can disambiguate by whichever the CCTV software emits.

## Operator resolution

The companion receives an operator label from the CCTV software
(a name, initials, or both). It passes both through. Server-side
resolution runs in order:

1. Exact match on `initials` (case-insensitive) among active
   operators → use that user.
2. Exact match on full name → use that user.
3. Fuzzy match with edit distance ≤ 2 on full name → return 422
   with the top 3 candidates, companion prompts or logs for PM
   triage.
4. No match → return 422 with an "unknown operator" code. The
   companion holds the draft locally and retries on the next
   poll, or flags for PM review.

The "ambiguous" case (two operators share initials) is handled
the same way as fuzzy mismatch: 422 with candidates. There are
no plans today for two operators with identical full names, so
that gets a 500.

The resolver is idempotent and cheap enough to run on every
request — don't cache it on the companion side, cache TTLs create
stale-operator bugs that are indistinguishable from token
compromise.

## Draft ownership

The draft row is owned by the resolved `userId`, not by the
token. Consequences:

- The real operator sees it in their drafts list and can edit or
  submit it from the web app.
- A typo in the CCTV operator field puts work under the wrong
  user. Correction is a PM reassignment action, not a security
  concern — the audit log preserves the token that created it.
- Two operators working the same truck in one day each get their
  own drafts. The companion doesn't need to know which operator
  "owns" the workstation.
- A token never touches its own drafts for update, delete, or
  finalize. Those are session-only actions. The only thing a
  token does after creating a draft is append entries to it.

## Hard invariants (scope-independent)

Regardless of which scopes a token holds:

1. **No finalization.** `POST /api/submissions/[id]/submit` is
   always session-only.
2. **No PM actions.** Accept, elect, qc, reject, reopen, flag —
   all session-only. The `isPmPlus` guard must reject tokens
   unconditionally.
3. **No writes to non-draft submissions.** A token's draft has
   moved to `submitted` or `locked` while the companion was
   offline? Ingest of more entries against that draft returns
   409; the companion logs and stops retrying.
4. **No deletes.** Append-only. Corrections happen through the
   web app.
5. **No cross-entity reads.** The `/api/ingest/*` surface is the
   only one tokens can call; endpoints under `/api/submissions/*`
   reject tokens.
6. **No admin endpoints.** Users, trucks, projects, settings,
   service tokens themselves — all session-admin-only.

## Audit trail

The `Event` audit table carries three actor columns populated by
the recordEvent context helpers:

- `actorSource`: `EventActorSource` enum (`session` | `service_token` | `system`)
- `actorUserId`: plain integer (no FK); null when `actorSource = system`
- `actorTokenId`: plain integer (no FK); populated only for `actorSource = service_token`

For a token-authored event, both `actorUserId` (resolved operator)
and `actorTokenId` (authenticating machine) are recorded. PM
dashboards default to filtering `actorSource = session` so
machine-authored drafts don't flood the review queue; the admin
token-detail page filters on `actorTokenId` for the forensic "what
did this token do" feed.

System-authored rows (scheduled CLI jobs — notifications dispatch,
auto-lock, uploads sweep — and other automated cleanup) get
`actorSource = system` with null `actorUserId` and null `actorTokenId`.
The admin audit page surfaces them as a `System` pseudo-actor pill in
the multi-actor filter; selecting the pill scopes the feed to system
events, deselecting any actor filter includes them in the global view.

See [`audit.md`](audit.md) for the full Event contract including
the per-action payload schemas.

## Failure modes and mitigations

- **Stolen token** — attacker can only create draft submissions
  and entries for active operators, can't read anything they
  don't already know, can't finalize. Worst case is garbage
  drafts that a PM deletes and an "investigate this token"
  audit-log query. Mitigation: short-ish `expiresAt` (default 1
  year), immediate revocation via `active = false`, audit trail
  keeps all their activity traceable.
- **Replayed request** — ingest endpoints are idempotent by
  design. Resubmitting the same entry POST with the same
  segment-key results in a no-op or a duplicate that election
  resolves to the newest. Photo upload by filename + entryId is
  also idempotent.
- **Operator misidentification** — see "Operator resolution".
  422 with candidates, companion or PM resolves.
- **Draft conflict** — companion wants to append to a draft that
  was already submitted. 409. Companion logs and stops. PM
  decides whether to reopen the submission or discard the
  pending ingest.
- **Runaway companion** — a buggy release spams the ingest
  endpoint. Mitigation: per-token rate limit (default 100
  req/min, configurable per token). 429 is sticky — companion
  backs off exponentially.
- **Token enumeration** — same defense as login: bearer tokens
  are verified via constant-time compare on the hash; invalid
  tokens do the same work as valid ones to prevent prefix-based
  timing attacks. The `keyPrefix` index is a correctness
  optimization, not a security shortcut.

## Out of scope for this spec

- **SSO for the companion.** Machine credentials are machine
  credentials. If we want per-operator SSO from the truck
  workstation in the future, that's a separate design.
- **Automatic submission.** Spec-side decision deferred: the
  companion creates drafts; humans finalize. Revisiting this
  requires a confidence model for "is this draft actually
  complete" that doesn't exist yet.
- **Token rotation without downtime.** Current plan is create
  new → deploy → revoke old, with ~5 minute overlap. Rotation
  without overlap would require dual-token support in the
  companion, which is a C#-side feature.
- **Scopes on the existing `/api/submissions/*` surface.** Under
  this spec the ingest surface is a clean split — `/api/ingest/*`
  for token writes, `/api/submissions/*` flipped to session-only
  with tokens returning 403. No retrofitted scopes on the existing
  shared routes.
- **Per-project token restrictions.** A token could be scoped to
  a single `projectId` rather than all projects. Useful for
  subcontractor workflows but not needed for the first-party
  truck fleet. Add it when a subcontractor asks.
