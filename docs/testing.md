# Testing

The pipe-tree query layer is the application's load-bearing logic — election, continuation pairing, foundation reachability, full-trace, obligation rollup, address roster derivation. It's pure derivation over a SQL fixture, which makes it ideal for high-coverage spec-driven tests. API handlers and end-to-end flows wrap this core; both deserve their own test layer with their own conventions.

The rig described here is **built and running** (`npm test`). What's filled in vs. still a matrix to populate is called out per layer.

## The stack

- **Vitest** — runner. ESM-native, fast watch, parallel by default, `expect` API. Two projects (see `vitest.config.ts`):
  - `unit` (`tests/unit/`) — pure logic. No `globalSetup`, no `DATABASE_URL`, no Prisma client. Runs on any host; this is the pre-commit gate.
  - `integration` (`tests/integration/`) — DB-touching. A `globalSetup` drops + recreates `pipetree_test` and `db push`es the schema once per run; tests connect to it. CI runs both.
- **Dedicated test database on the existing local Postgres.** `pipetree_test` on `localhost:5432`, derived from `DATABASE_URL` by swapping the DB name. `db push` (not `migrate deploy`) so tests validate code-vs-schema fidelity; migration-vs-prod fidelity is a separate discipline (restore a prod backup, `migrate deploy` against it).
- **Typed factories** (`tests/helpers/factories.ts`) — `makeSubmission`, `makeMainlineRun`, `makeLateralRun`, `makeTap`, `makeContinuation`, … Domain builders that compose valid scenarios. Not faker dumps.
- **Shared baseline world** (`tests/helpers/world.ts`) — `buildBaselineWorld(client)` gives a fresh client + project + operator + truck; factories layer the specific scenario on top.
- **Real session minting** (`tests/helpers/auth.ts`) — `loginAs(role)` mints a genuine better-auth session (see Layer 2).

## Layout

```text
tests/
├── helpers/
│   ├── setup.ts           # globalSetup: drop+create pipetree_test, db push, seed Settings
│   ├── db.ts              # test() wrapper — injects tx + auto-rollback (Layer 1)
│   ├── world.ts           # buildBaselineWorld — client + project + operator + truck baseline
│   ├── factories.ts       # makeSubmission / makeMainlineRun / makeLateralRun / makeTap / …
│   └── auth.ts            # loginAs(role) — real signed session cookie (Layer 2)
├── unit/                  # pure logic: enum labels, validation, CLI helpers, format fns
├── integration/
│   ├── pipe-tree/         # Layer 1: query-layer derivation (where the hard bugs live)
│   ├── audit/             # Layer 1: recordEvent / audit write path
│   └── api/               # Layer 2: route handlers, end to end (auth → write → audit → response)
└── e2e/                   # Layer 3: golden paths only (Playwright, separate runner) — deferred
```

## Layer 1 — domain derivation & write paths (rollback-tx)

The pipe-tree readers and the audit write path run **inside the test's transaction**. The `test()` helper (`tests/helpers/db.ts`) wraps each body in `prisma.$transaction(tx => { await fn(tx); throw ROLLBACK })`; tests receive `tx` and use it as their client. Mutations vanish at the test boundary, so the shared schema stays clean regardless of order or parallelism. The readers accept `(tx = prisma)` so they compose inside that tx.

This is the right isolation here because the code under test is a *function over a client* — hand it the test's `tx` and it never escapes the transaction. **It does not work for HTTP handlers** (next section): a handler writes through the `prisma` singleton, not a tx you control, so a wrapping transaction would never see — or roll back — its mutations.

## Layer 2 — API route handlers, in process

**Call the real exported handler with a `Request` carrying a real signed session cookie.** No running server, no mocked auth, no mocked DB. This exercises the whole handler against real Postgres: auth, the role gate, id parsing, the not-found / validation guards, the transactional write, the audit event, and the response status — the thing that actually ships.

```ts
import { PATCH } from "@/app/api/entries/[entryId]/accept/route";
import { loginAs } from "../../helpers/auth";

const { cookie, userId } = await loginAs("manager");
const req = new NextRequest(`http://localhost/api/entries/${id}/accept`, {
  method: "PATCH",
  headers: { cookie, "x-request-id": "req_test…" },
});
const res = await PATCH(req, { params: Promise.resolve({ entryId: String(id) }) });
expect(res.status).toBe(200);
// …then assert the committed DB rows + the audit Event, scoped to `id`.
```

`tests/integration/api/accept.test.ts` is the reference.

**Why in process, not a booted server.** `getApiContext(request)` reads auth *entirely from the request it's handed* (`auth.api.getSession({ headers })` + the `authorization` / `cookie` headers) — never from `next/headers`. So a constructed `Request` with a real session cookie drives real auth without a server. The only things skipped vs full HTTP are Next's routing/middleware shell and the network hop — and auth lives in the handler, not middleware, so that's not a coverage gap. In process is faster, needs no build, and adds no mocks. A booted server (Playwright) is reserved for Layer 3, where the *browser* is the point.

**`loginAs(role)` mints a genuine session** (`tests/helpers/auth.ts`): a fresh user + credential account, a real `auth.api.signInUsername` exchange, the better-auth-signed session cookie, **and** the `device` cookie the binding check requires (the `session.create.before` hook records its fingerprint; without it `getApiContext` rejects the session). Memoized per role per worker, so the suite signs in at most once per role — under the per-IP login rate limit, cheap. Usernames are alphanumeric (the username plugin rejects hyphens); the integration vitest project passes `AUTH_PASSWORD_PEPPER` / `BETTER_AUTH_SECRET` / `BETTER_AUTH_URL` through to workers (the auth modules read them at import, and vitest doesn't auto-load `.env`).

**Isolation is self-scoping, not rollback.** Because the handler commits through the singleton, Layer 2 tests don't use the `test()` rollback wrapper — they use plain `it()`, build their own data through the singleton, and assert **only on the rows they created** (never global counts). `pipetree_test` is dropped + recreated per run, so committed rows never leak across runs; unique-keyed factory data never collides within a run. A failed test even leaves its rows behind to inspect — the opposite of rollback. (Watch the gotcha this surfaced: `@unique` columns like `User.initials` must be genuinely unique per committed row, not merely unique-within-a-tx.)

**The audit-context seam.** A write handler has one other request-scoped read besides auth: `currentContext(ctx)` captures the audit request context (`x-request-id`, IP, UA). It now takes an optional `request` — `currentContext(ctx, request)` — and reads those from `request.headers` (the proxy stamps the same headers the test supplies), instead of the ambient `next/headers`. **A write-handler test requires the route to thread `request` into its `currentContext` call.** The accept route does; the other ~55 write routes still use the `next/headers` fallback and migrate one at a time as each gets a test. Once all are threaded, the fallback and `getRequestContext` can be deleted.

## Layer 3 — E2E (Playwright, deferred)

Golden paths only (operator submission, PM accept, draft autosave) and nothing else. Boots `next start` + a fresh test DB; the browser is the reason to pay for it. Not yet built — coverage lives in Layers 1 and 2, where tests run in milliseconds.

## Why this shape

**Layered by what fails, not by what file the code lives in.** Pipe-tree bugs (election, pairing, BFS) are different beasts than handler bugs (auth, validation, response mapping) which are different from UX bugs (form flow, races). Mixing layers produces tests that fail for unrelated reasons.

**Shared baseline, per-test scenarios.** The middle path between "one giant shared seed" (couples tests via implicit state) and "build everything from scratch every test." `buildBaselineWorld` gives the boring infrastructure; factories give the specific scenario the assertion is about.

**Real Postgres, real Prisma, real auth — no mocks at any boundary that matters.** The query layer's job is translating SQL semantics into spec answers; mock the SQL and you've mocked the thing under test. The handler's job includes auth and the write; mock those and the test stops proving the route works.

**`scripts/dev/seed-spec-coverage.ts` stays a dev tool, not a fixture.** Its value is "load it, browse the project page, eyeball each spec scenario." Decoupled from the rig, which builds its own data via factories.

## CI

Both vitest projects run in CI against a `postgres:` service container (same connection-string contract as local — no testcontainers, no Docker for local dev). Typecheck + lint are separate jobs. `unit` also runs in the pre-commit gate; `integration` does not (it needs Postgres).

## Out of scope (for now)

- **UI component tests.** Interaction testing is Layer 3's surface.
- **Photo / file-upload pipelines.** File-on-disk concerns belong to their own suite.
- **Performance / load.** Correctness first; perf budgets if and when they become real.

Deferred, not rejected.
