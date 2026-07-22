---
implementedBy:
  - src/lib/auth/
  - src/app/api/submissions/[id]/archive/route.ts
  - src/app/api/submissions/[id]/unarchive/route.ts
  - src/app/api/submissions/[id]/lock/route.ts
  - src/app/api/submissions/[id]/unlock/route.ts
  - src/app/login/login-form.tsx
  - src/components/ui/password-strength.tsx
stability: current
---

# Auth Platform

Spec for the authentication and authorization layer. Companion
to [`service-tokens.md`](service-tokens.md), which covers the
machine-identity half of the story.

Built on better-auth with database-backed sessions. Every API
route runs through a dual-source auth context — human sessions
or machine tokens — that resolves to a uniform `ApiContext`.
Role guards are closed by default, capabilities are derived from
roles, and every write is audited with its source identified.

## Rules

1. **Two sources, same contract.** Every API route's caller is
   either a session or a machine token. `getApiContext` returns
   a uniform `ApiContext` with a `source` discriminator.
   Downstream reads `source`, `userId`, `role`, and `tokenId`.
   (Per-token `scopes` are **target-state**, not built — see
   [`service-tokens.md`](service-tokens.md); today a token is
   bypass-everywhere on the routes that admit it.)
2. **Guards admit tokens only where a policy opts in.** Two policies
   accept service tokens — `authenticated` (any valid caller) and
   `canSubmit` (editor+ session OR any token) — so the token surface is
   the data-ingest + read routes (entry POST/DELETE, submission
   create/submit, list reads, attachment uploads), which branch on
   `ctx.source` and resolve the operator via `operatorInitials`. The
   `session` and `pmOnly` policies reject tokens: the PM review actions
   (`accept`, `qc`, `verify`) are `pmOnly`, session-only. Scope-gated
   admission (a token passing only when its `scopes` list permits) is
   target state, not current behavior.
3. **Sessions are revocable in constant time.** Deleting the
   session row invalidates one login on the next request.
   Deleting all sessions for a user (`session.deleteMany`)
   invalidates every live login. Both paths take effect on the
   very next request — no JWT-expiry window, no cache
   invalidation latency.
4. **Role checks at the call site.** Thin predicates (`isAdmin`,
   `isPmPlus`) wrap role-string comparisons. Adding a role is
   updating the predicates, not a grep-for-role-strings pass.
5. **Audit captures source.** Every write-path audit row records
   `session`, `service_token`, or `system` as the origin. PM
   review surfaces default to session-only.

## Session strategy

**Design principle: spend all the friction at login, then trust
the session wholesale.** Every defense we can reasonably apply
lands on the initial auth. After that, the session gets out of
the user's way entirely. If the initial auth is compromised,
revocation is instant; otherwise the session IS the trust.

The tradeoffs this encodes:

- **All friction is spent at login.** Strong password policy
  (length + complexity + HIBP breach check), login rate limit
  with lockout, timing-equalized argon2id to block username
  enumeration, hardened cookie (`__Secure-` prefix in prod,
  `Secure`, `HttpOnly`, `SameSite=Lax`). Every protection we
  can bolt onto the login flow is on.
- **After login, the session gets out of the way.** No "confirm
  your password to change your email" dialogs. No step-up
  challenge on PM actions. No inactivity timeout. No periodic
  password rotation reminders — forced rotation demonstrably
  makes passwords _worse_, not better. The user's job is to do
  the work; the session's job is not to interrupt them.
- **Session lifetime balances the two.** 7 days absolute with a
  1-day slide on activity. Long enough that daily work isn't
  interrupted by unexpected logouts; short enough that a stolen
  session expires on its own within a week even without active
  revocation.
- **Revocation is instant when it's needed.** Row `DELETE`
  invalidates one session on its next request. Deleting all
  sessions for a user invalidates every login. Admin-forced
  "log out everywhere" is one Prisma call.
- **Compromise is detected via audit, not via challenge.** The
  audit log records `source` and the authenticating identity
  of every write. Suspicious activity shows up in the log —
  not via a "prove you're really you" prompt that users learn
  to dismiss.

This posture works because the threat model is weighted toward
"known users doing legitimate work on a small internal tool,"
not "hostile anonymous internet." The admin users practice
reasonable operational security; the field operators need to
move fast or they stop using the PWA; there are few enough
people in the system that a compromised account surfaces
quickly in the audit trail.

### Mechanics

Sessions are database-backed rows managed by better-auth. One
row per active login, keyed on the session token stored in the
cookie. Sessions carry `{ userId, deviceFingerprint }` — role
and all other domain fields are looked up per-request from the
User row.

Cookie: `__Secure-better-auth.session_token` in prod (no prefix
in dev). `HttpOnly; Secure; SameSite=Lax; Path=/`. Absolute
lifetime **`SESSION_MAX_AGE_DAYS` days** (default 7). A successful
request within the **`SESSION_UPDATE_AGE_HOURS` hours** slide window
(default 24) resets the slide. Both env-tunable.

### Device binding

Each session row carries a device fingerprint computed at
issue time from a client-held random token stored in a
separate device cookie (`__Secure-device` in prod, `device`
in dev — prefix follows the same rules better-auth uses for
its own cookies). On every request, the device cookie
presented alongside the session token must hash to the
fingerprint stored on the session row. Mismatch → session is
deleted, user redirected to login with reason
`device_mismatch`.

The fingerprint is `sha256(deviceCookieValue)` — nothing
else. UA family / platform are deliberately excluded even
though they'd make the fingerprint "stronger" in a narrow
sense: browsers update on a silent cadence (Chrome monthly)
and any UA-derived binding would kill every active session
on every update. The binding strength we actually want comes
from the random cookie value (32 random bytes = 256 bits) —
UA adds no real entropy, and including it only creates
invalidation events that are indistinguishable from an
actual attack.

**Multi-device is first-class.** There is no "one active
session" cap. A user may hold N concurrent sessions — truck
workstation, phone, laptop — each bound to its own device
and working independently. Operators with a workstation +
phone setup are the motivating case and the design handles
them by construction: two login events on two devices create
two session rows with two fingerprints, and each device
cookie only works from the machine it was issued on.

A stolen session cookie replayed from any other device fails
the fingerprint check and is killed. This defeats the most
common real-world session-theft scenarios (XSS exfiltration
of one cookie, backup-file leak, unattended truck
workstation) without any friction cost to legitimate users.
Full device compromise (attacker exfiltrates BOTH cookies
from the same browser profile) is explicitly out of scope —
no session-layer defense stops that, and it's the attack
shape where host-level EDR has to carry the weight.

**Implementation.** Fingerprint generation runs inside
better-auth's `databaseHooks.session.create.before` hook: it
reads the device cookie off the incoming request (or mints
one on the fly if this is a first login from this device),
hashes it, and writes the digest onto the Session row being
created. Verification runs in three places: the Next.js
proxy for UI routes, `getApiContext` for API routes, and
`getSessionUser` for server components — any of them can
return independently, so each has to enforce the binding on
its own path rather than relying on an upstream gate.
Mismatch always deletes the row via `prisma.session.delete`
before returning the unauthenticated response, so a single
replay is enough to burn the session on the attacker side
too.

### Active sessions visible to the user

The profile page surfaces a "Signed in on" list showing each
active session with a human-readable device label
("Chrome on Windows", "Safari on iPhone"), last-seen
timestamp, and a "Sign out" button that DELETEs the session
row. Lets a user discover and kill a session they don't
recognize — self-serve revocation without an admin in the
loop.

### Password-change side effects

Changing a password via the profile page invalidates every
other live session for the user (via better-auth's
`revokeOtherSessions: true`) — all other devices must re-auth
on their next request. The current device keeps its session.
Drafts, submissions, entries, and every other user-owned row
are untouched. A draft saved every 2 seconds to a DB row
owned by the user survives password change trivially; the
re-login on other devices picks up exactly where the user
left off.

## Service tokens

Bearer tokens for machine identities. Primary consumer is the
C# companion on truck workstations; full spec in
[`service-tokens.md`](service-tokens.md).

Authenticated via `Authorization: Bearer <token>` header. Never
pass PM-level guards regardless of scope, and only access the
`/api/ingest/*` surface. Cookie-authenticated routes are
invisible to them.

## User onboarding

New users enter the system via an admin-initiated invite flow.
No admin ever types or shares an initial password.

1. **Admin creates the user row** with name, email, initials,
   and role. Email is required (`User.email` is `NOT NULL`).
   The row is created with `active = false` and a random
   placeholder password the admin never sees (better-auth's
   admin plugin requires a credential Account row on create).
2. **System generates a one-time invite token** and stores its
   SHA-256 hash in the `Verification` table with identifier
   `invite:{userId}`. Tokens are single-use, expire in 72
   hours, and the raw token value is delivered once via email
   and never stored in plaintext.
3. **System sends an invite email** to the user's address. The
   email contains a one-time link to `/invite/{token}` and the
   user's assigned username (because the user doesn't know
   what it is yet).
4. **User follows the link** to a public set-password page.
   The page shows their username read-only and a password
   field. The password goes through the full policy (12+ chars,
   complexity, HIBP breach check) before submission.
5. **On submit**, the password is hashed with argon2id + pepper,
   written to the credential Account row, `active` flips to
   `true`, `onboardedAt` is set, the `Verification` row is
   deleted, and the user is auto-signed-in (session cookie +
   device cookie set on the response) and redirected to the
   dashboard.
6. **Expired or lost invites** can be regenerated by admin
   action on the user's detail page. Regeneration invalidates
   any outstanding invite for that user and issues a new one.

### `onboardedAt`

`User.onboardedAt` (`DateTime?`) distinguishes "pending invite"
(`null`) from "admin-deactivated" (`active = false` but
`onboardedAt` is set). Both read as `active = false` at the
schema level, but the admin surface uses `onboardedAt` to
decide which recovery action to show — "Resend invite" for
pending users, "Activate" for deactivated users.

## Password reset

Self-serve. No admin involvement required for routine resets.

1. **"Forgot password" link on the login page** takes the user
   to `/forgot`. They enter either their username or their
   email address — whichever they remember.
2. **System looks up the matching user** and, if one exists,
   issues a reset token stored in the `Verification` table
   with identifier `reset:{userId}`. Tokens are single-use,
   1-hour expiry. The HTTP response is always 200 with a
   generic "if the account exists, a reset email has been
   sent" message — no enumeration via the response body or
   timing (the lookup + token mint + email send run
   fire-and-forget so the response returns immediately
   regardless of match).
3. **Reset email includes the matched username** alongside the
   reset link. This is the deliberate escape hatch for "I
   forgot whether I registered as `tv` or `tyler` or
   `tylerv`": the login endpoint never reveals it, but the
   reset flow does, because an attacker exploiting this would
   already need to be reading the victim's inbox (at which
   point they have everything anyway).
4. **User follows the link** to `/reset/{token}`. The page
   asks for a new password, subject to the full policy. On
   submit, the password is hashed with argon2id + pepper,
   written to the credential Account row, every live session
   for the user is deleted (`session.deleteMany`), the
   `Verification` row is deleted, the user is auto-signed-in,
   and redirected to the dashboard.
5. **Admin-initiated reset.** `POST /api/users/[id]/reset-password`
   mints the same kind of reset token and sends the standard
   reset email. The recipient clicks through the same
   `/reset/{token}` flow. Works for any role; admins can reset
   other admins.
6. **The one irrecoverable case.** If the only admin forgets
   their own password AND cannot access their own email,
   direct database access is the only recovery path. Mitigated
   by (a) having more than one admin when practical, (b)
   keeping admin email credentials separately recoverable.
   Documented so the answer exists if it ever matters.

### Verification table

All single-use tokens (invite, reset, future email-change)
share the `Verification` table that better-auth provisions.
Each kind gets its own identifier prefix so one row can't be
accepted against the wrong flow:

| Kind           | Identifier              | TTL      |
| -------------- | ----------------------- | -------- |
| `invite`       | `invite:{userId}`       | 72 hours |
| `reset`        | `reset:{userId}`        | 1 hour   |
| `email-change` | `email-change:{userId}` | 24 hours |

`value` stores `sha256(rawToken)`. The raw token travels in
the URL. On acceptance the row is deleted (single-use). Token
helpers live in
[`src/lib/auth/invite-token.ts`](src/lib/auth/invite-token.ts).

**Share links** reuse the same token discipline (32-byte hex in
the URL, SHA-256 in the DB) but live in their own `ShareLink`
table, NOT the Verification table — they are multi-use,
revocable, and carry view bookkeeping, none of which fits the
consume-on-accept shape. See
[share-links.md](share-links.md).

## Role system

Three roles:

- `admin` — full access plus admin-only capabilities. Typically
  one person.
- `manager` — PM doing day-to-day project work. Owns the admin
  area for users, trucks, projects, and settings. Cannot manage
  machine credentials or assign roles.
- `operator` — field tech creating submissions from a truck
  workstation.

Access is gated by role predicates at the call site:

```ts
isAdmin(ctx); // ctx.role === "admin"
isPmPlus(ctx); // ctx.role in ["admin", "manager"]
```

Service tokens will check their `scopes` array instead, once that
lands (target-state — see [`service-tokens.md`](service-tokens.md));
today a token is admitted wholesale by the few guards that accept it.
Adding a role is updating the predicates. Adding a capability is a new
predicate.

### Admin-only capabilities

Two boundaries separate admin from manager:

- **Service token CRUD** (`admin:tokens:manage`). Machine
  credentials have blast radius beyond any one project and
  belong only to the admin.
- **Role assignment** (`admin:users:assign-role`). Granting or
  revoking admin/manager is privilege escalation. Managers
  create users and edit profile fields but never touch role.

Everything else in the admin area (users, trucks, projects,
settings) is manager-accessible. No layout-level gating — each
route handler checks role directly.

### Admin access

Admin means full access. An admin manages every user, every
session, every token, every project, every setting — including
their own row. The UI adds no gates on top of the role. The
capability boundary between admin and manager lives at the
route handler, not the UI — managers share the admin surface
minus `admin:users:assign-role` and `admin:tokens:manage`.

The only legitimate use of "is this the current user?" in the
admin UI is display chrome, like a "(you)" label next to a row
in a list.

**Three exceptions** where self-identity hides or disables an
action — not because the admin "shouldn't be trusted," but
because the action is logically nonsensical on yourself:

1. **Delete-self is blocked.** Deletion cascades through
   user-owned data and is irrecoverable. Guard lives on
   `DELETE /api/users/[id]`, not in the UI.
2. **Deactivate-self is hidden.** Deactivating yourself boots
   your own session and requires another admin to reactivate.
   That's not a deliberate choice — it's locking yourself out.
3. **Reset-password-self is hidden.** If you're logged in you
   already have access — use Change Password on the profile
   page. The reset flow exists for users who _can't_ log in.

## Cookie posture

`SameSite=Lax` is the baseline. What it buys:

- Cross-site top-level `POST` is blocked. Classic
  `<form method=post>` CSRF is defeated.
- Cross-site top-level navigation still allows the cookie.
  Attacker links that hit GET endpoints can carry the session
  cookie — which is why the no-GET-mutation invariant below is
  load-bearing.
- Subdomain siblings count as same-site. Acceptable because we
  don't run user-content subdomains.

`SameSite=Strict` is rejected: it breaks email-click flow
(clicking "view this project" in a notification forces re-auth
every time).

**Invariant: no GET endpoint mutates state.** Any GET route
that writes to the DB or sends mail is a latent CSRF. Enforced
by review and confirmed by audit grep on
`export async function GET` paired with
`prisma.*.{create,update,delete,upsert}` or mailer calls. The
`POST`-as-mutation convention is how the codebase is written.

## CSRF

Every mutating request (`POST`, `PATCH`, `PUT`, `DELETE`)
passes through Next.js middleware at
[src/proxy.ts](src/proxy.ts) that validates request origin
before the route handler runs:

1. If `Origin` is present, it must match the request's own
   origin (`request.nextUrl.origin`). Mismatch → 403.
2. If `Origin` is absent, fall back to `Referer` — some proxies
   strip Origin. Same check.
3. If both are absent on a mutating method, reject.
4. Bearer-token requests (service tokens) are exempt. They're
   not cookie-auth, so CSRF doesn't apply.
5. Safe methods (`GET`, `HEAD`, `OPTIONS`) are unchecked — the
   no-GET-mutation invariant covers them.

Zero client-side plumbing: browsers send `Origin` automatically
on same-origin requests. Runs before auth-context resolution
so unauthenticated CSRF attempts short-circuit without touching
the DB.

## API rate limiting

Three-tier in-memory rate limiting on all `/api/*` routes
(except `/api/auth/*` which better-auth's built-in limiter
covers separately):

| Scope             | Default      | Env knob                        | Keyed on      | Enforced in     |
| ----------------- | ------------ | ------------------------------- | ------------- | --------------- |
| Per-IP (backstop) | 1000 req/min | `RATE_LIMIT_API_IP_PER_MIN`     | Request IP    | `proxy.ts`      |
| Per-session       | 300 req/min  | `RATE_LIMIT_API_SESSION_PER_MIN`| `ctx.userId`  | `getApiContext` |
| Per-token         | 100 req/min  | `RATE_LIMIT_API_TOKEN_PER_MIN`  | `ctx.tokenId` | `getApiContext` |

Per-IP runs in the proxy before auth resolution — catches
broad DoS regardless of caller identity. Per-session and
per-token run inside `getApiContext` after the caller is
identified.

Two public endpoints have tighter per-endpoint overrides on
top of the global backstop:

| Endpoint                     | Default       | Env knob                              |
| ---------------------------- | ------------- | ------------------------------------- |
| `/api/invites/accept`        | 5/hour per IP | `RATE_LIMIT_INVITE_ACCEPT_PER_HOUR`   |
| `/api/password-reset/accept` | 5/hour per IP | `RATE_LIMIT_RESET_ACCEPT_PER_HOUR`    |

All five values resolve at module load via `src/lib/auth/limits.ts`
(empty / malformed / non-positive env values fall back to default —
no crash, no silent change). A restart picks up env changes.

Implementation: `src/lib/auth/rate-limit.ts`, in-memory
sliding window, single-process. Moves to Redis via
`secondary-storage` only if we ever scale to multiple Node
processes. Admin-UI tunability (Settings-row backed) hasn't
landed — the env-driven path is the entire surface today.

## Password policy

- **12+ characters** with at least one each of uppercase,
  lowercase, number, and special character. No upper bound —
  long passphrases are welcome.
- **Every password is checked against Have I Been Pwned at set
  time.** Hard block any match (count ≥ 1). Enforced via
  better-auth's `haveIBeenPwned` plugin which intercepts at
  sign-up and password-set time. The plugin uses HIBP's
  k-anonymity range API — we hash the password with SHA-1,
  send only the first 5 hex chars of the hash, and scan the
  returned suffix list locally. The password itself never
  leaves our process.
- HIBP check runs automatically on user creation, invite
  acceptance, and password reset/change via the better-auth
  plugin. Never on login — the password was already screened
  when it was set.
- HIBP unreachable → fail open. Log a warning, allow with local
  policy still enforced. A third-party outage must not take
  down user creation.
- **Passwords are hashed with argon2id + a server-side pepper.**
  argon2id is the OWASP-recommended password hash as of the
  2015 Password Hashing Competition — memory-hard (so GPU
  attacks don't get linear speedup per core), tunable via
  parallelism / memory / iteration cost, and meaningfully
  stronger than bcrypt against offline attacks on modern
  hardware. A random secret from env (`AUTH_PASSWORD_PEPPER`)
  is appended to the plaintext before hashing. The pepper
  lives in env, not the database. A DB exfiltration without
  the pepper yields hashes that cannot be offline-cracked
  even against weak underlying passwords — the attacker would
  need both the DB dump and the application secrets.
  Implementation library is
  [`@node-rs/argon2`](https://www.npmjs.com/package/@node-rs/argon2)
  — Rust-backed native bindings via NAPI, ships prebuilt
  binaries for Linux, macOS, and Windows (x64 + arm64), no
  system packages or build-time deps required.
- Missing-user and inactive-user login attempts run the same
  argon2id verify against a precomputed constant hash as real
  users, so response time cannot be used to enumerate valid
  usernames.

Utility lives at
[src/lib/auth/password.ts](src/lib/auth/password.ts):

```ts
function validatePassword(password: string): { valid: boolean; error?: string };
function hashPassword(password: string): Promise<string>; // argon2id + pepper
function verifyPassword(password: string, hash: string): Promise<boolean>; // argon2id + pepper
```

Route handlers call `validatePassword` at set time, then
`hashPassword` to store. HIBP is handled by the better-auth
plugin at the framework layer, not by route handlers.

## Login rate limiting

**Per-IP, via better-auth's built-in `rateLimit` config.** See
[src/lib/auth/server.ts](src/lib/auth/server.ts) for the
per-path custom rules. Memory-backed, single-process, keyed on
request IP automatically by better-auth. Enabled in dev and
prod (better-auth defaults to prod-only; we override so manual
testing verifies the protection).

Per-path limits on `/api/auth/*`:

- `/sign-in/username`: **5 attempts per 15 minutes per IP**.
  Same threshold as the original per-username rule but keyed on
  IP — an attacker running many passwords against one username,
  or credential-stuffing many usernames against one password,
  both trip the same limit on their source IP.
- `/sign-in/email`: same as username.
- `/forget-password`: 5 per hour per IP. Keeps the reset-email
  path from becoming an email-address enumeration oracle.
- Everything else: default 100 requests per 60 seconds per IP.
  Generous enough for legitimate clients, tight enough to catch
  runaway scripts hitting any of the less-sensitive endpoints
  (sign-out, get-session, etc.).

**Per-username tracking is not implemented.** Better-auth's
built-in limiter is per-IP and that's the correct primary
defense for our threat model. Per-username locking (the
pre-migration limiter's original design) is actually a _DoS
vector_ at scale: any attacker can lock a known user out just
by spamming that username from a botnet. The per-IP layer
catches the same targeted brute-force case (a sustained attack
against one user from one source IP) without opening that
window. If a future threat model requires per-username tracking
as a defense-in-depth layer on top (e.g., large team with many
legitimate source IPs where per-IP locking is too coarse), it
can be added via a `databaseHook` on the sign-in path that
tracks username counts independently.

**Login error invariant.** Every failed login returns a single
generic message — "invalid username or password" — regardless
of which was wrong or whether the username exists at all. This
is the companion to the timing-equalization work; a specific
error message would undo it. The intentional escape hatch for
"I forgot which username I registered with" is the Password
Reset flow below: its email includes the matched username, so
users who need to rediscover their username do it via reset,
not via the login endpoint.

**429 responses are treated distinctly from 401.** Rate-limit
responses are keyed on IP, not on credentials, so surfacing
them as "Too many attempts, try again in a few minutes" leaks
no information about whether the username is valid. The
generic-error invariant applies to the credential-validation
axis; the rate-limit axis is orthogonal.

## Audit log

The `Event` table carries actor identity via three columns —
`actorSource`, `actorUserId`, `actorTokenId` — populated by the
`currentContext(ctx)` / `systemContext()` helpers that materialise
the request context into the recordEvent call:

```prisma
enum EventActorSource {
  session       // Human via session
  service_token // Machine via service token
  system        // Automated (scheduled CLI jobs, notifications, cleanup)
}
```

`actorTokenId` is populated for `actorSource = service_token` rows.
`actorUserId` is populated whenever an identity is resolved — a
token-authored entry records both the authenticating token AND the
resolved operator (the data owner). All three columns are plain
integers (no FK) so an Event row survives the deletion of anything
it references. See [`audit.md`](audit.md) for the full table contract.

Write path: every state-changing route calls `recordEvent({ ... })`
with `...currentContext(ctx)` spread in (for HTTP request handlers)
or `...systemContext()` (for CLI subcommands and other background
jobs). The auto-lock CLI at [`src/lib/submissions/lock-overdue.ts`](../../src/lib/submissions/lock-overdue.ts)
(invoked by the `submissions:lock-overdue` systemd timer) is the
canonical system-actor reference.

Surface consumers (schema + helpers shipped; UI filters are
still the work of the PM-review and token-detail pages):

- **PM review dashboards** default to `actorSource = session` to
  hide the machine ingest stream.
- **Entry detail views** show an "ingested via Truck 3" badge
  when `actorSource = service_token`, linking to the token's
  activity page.
- **Admin token detail page** shows a live feed of actions by
  that specific token — the forensic answer when a token is
  suspected compromised.
- **`system` rows** render as "System" / "SYS" initials in the
  existing audit history UI and admin audit page; the admin
  audit page has a "Show system events" toggle off by default.

**Retention: indefinite.** Audit rows are small, they don't
meaningfully consume disk at this traffic level, and "when did
this actually happen" questions regularly reach years back. No
rotation, no purge, no TTL. If that ever becomes a problem,
the answer will be a partitioned archive table, not a delete.

## Out of scope

- **Passkeys / WebAuthn.** Possible future ask if field
  operator PWA login friction becomes a real complaint.
- **MFA for PM actions.** Second-factor gating on `accept`,
  `elect`, `admin:*`. Trigger: real incident or near-miss.
- **SSO via Microsoft 365.** Company runs on M365. Azure AD
  provider exists in better-auth. Trigger: leadership call on
  "one login for everything."
- **Per-tenant isolation.** Adds a `tenantId` dimension to
  every query. Trigger: subcontractor access becomes a real
  business ask.
- **Client reporting surface.** If clients ever need read access,
  build it as a separate product surface — per-project shareable
  links or per-client accounts — designed independently from
  internal tool auth, not as a viewer role on the existing user
  table.
- **Email change UX.** Deferred to the user manager redesign
  (bundled with sectioned per-section save forms). The token
  infrastructure is ready (`email-change` kind is reserved in
  `invite-token.ts`). Until then, admins can change a user's
  email via the admin user detail page Contact card.
- **Pepper rotation.** Dual-pepper pattern (current + previous,
  transparent rehash on login) is designed but not implemented.
  Trigger: first pepper compromise or scheduled rotation policy.
