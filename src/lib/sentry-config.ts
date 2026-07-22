/**
 * Sentry project identifiers and DSNs.
 *
 * Sourced from BUILD-TIME env, not committed in source. A DSN is a
 * publishable project identifier, not a cryptographic secret — it
 * ships in every client bundle regardless — but the org/project
 * identifiers tie the repo to a specific Sentry tenant, so they
 * live in CI configuration (plain Actions variables, not secrets)
 * rather than in a repo that may be read publicly. Unset → empty →
 * every `Sentry.init` site no-ops and the build plugin skips
 * upload: a public fork's build doesn't phone home to our Sentry.
 *
 * BUILD-time env, not runtime: browsers have no `process.env`, so
 * the client DSN must be inlined during `next build`; the reads
 * below are templates the build tools fill in (same mechanism as
 * SENTRY_RELEASE — see its docstring). Three inline mechanisms
 * cover every bundle: `next.config.ts`'s `env:` block (client +
 * server + edge), esbuild `define` in `scripts/build-cli.ts` /
 * `build-seed.ts` / `build-server.ts` (standalone bundles), and
 * `serwist.config.js`'s `define` (service worker). Prod's
 * `/etc/sysconfig/pipetree` never carries these — too late.
 *
 * Distribution model: pipetree ships as a single-tenant RPM from
 * one source repo. Errors from any downstream consumer of that RPM
 * route to the Sentry org configured at build — that's how runtime
 * failures reach a place where they can be debugged and fixed at
 * source.
 *
 * Transparency note: downstream operators can't trivially opt out
 * of error reporting today; the source is the canonical reference
 * for "what's collected." When pipetree grows past one operator,
 * the right shape is a transparent on/off toggle (Settings-backed,
 * with per-feature granularity for replay / performance / etc.).
 * Don't pre-build that infrastructure — current state is fine.
 *
 * Auth credentials for sourcemap upload (`SENTRY_AUTH_TOKEN`) are
 * NOT here — those are real secrets and stay as CI secrets
 * consumed only by the build plugin (`next.config.ts`).
 */

/** Sentry DSN. Same value for both browser and server runtimes —
 *  Sentry projects expose one DSN per project that's used across
 *  all SDKs; the project dashboard differentiates events by
 *  `runtime` tag (set in each init site). Two constants below only
 *  because they're imported by different surfaces, not because
 *  their values differ. */
const PROJECT_DSN = process.env.SENTRY_DSN ?? "";

/** Browser-side DSN — inlined into the client bundle by
 *  `next build` and into the service worker by `serwist build`
 *  (see serwist.config.js). Empty disables client-side Sentry
 *  init (no-op). */
export const CLIENT_SENTRY_DSN = PROJECT_DSN;

/** Server-side DSN — read by the Node and Edge runtimes. Empty
 *  disables server-side Sentry init (no-op). */
export const SERVER_SENTRY_DSN = PROJECT_DSN;

// SENTRY_ORG / SENTRY_PROJECT deliberately do NOT live here. They
// are build-plugin-only inputs, read straight from process.env in
// next.config.ts (a build-only module). This module ships into
// browser and service-worker bundles, where any `process.env.*`
// read that a bundler doesn't define-replace is a ReferenceError
// at module load (`process` doesn't exist) — an unused export
// holding such a read broke the SW once. Only env keys that EVERY
// consuming bundler replaces may be read here: SENTRY_DSN,
// SENTRY_RELEASE, NODE_ENV.

/** Per-build release identifier. Inlined into the source at build
 *  time by two parallel mechanisms — they exist as `pipetree@<version>`
 *  strings inside the built artifacts, not as runtime env reads:
 *
 *  1. `next.config.ts`'s `env:` block — Next.js sees this and
 *     literally replaces `process.env.SENTRY_RELEASE` with the
 *     value during `next build` for the Next bundles (client +
 *     server + SW).
 *  2. esbuild's `define` in `scripts/build-cli.ts`,
 *     `build-seed.ts`, `build-server.ts` — inlines the same value
 *     for the standalone CLI + seed + server.ts bundles. Without
 *     this, Sentry events from those runtimes would tag
 *     `release: undefined` because prod's env file doesn't carry
 *     SENTRY_RELEASE (it's a build-time concept, not a runtime
 *     knob).
 *
 *  So this `process.env.SENTRY_RELEASE` read in source is a
 *  template that the build tools fill in. The runtime value
 *  matches whatever `pipetree@<version>` was when the bundle was
 *  built — sourcemap uploads upload under that name so stack
 *  traces resolve to source.
 *
 *  Not operator-tunable in shipped artifacts. */
export const SENTRY_RELEASE = process.env.SENTRY_RELEASE;

/** Gate for `Sentry.init` — only initialize in production builds.
 *  `npm run dev` (development), `npm test` (test), and ad-hoc tsx
 *  runs (no NODE_ENV set) all evaluate false. Only `next build` +
 *  the shipped server (production) flip this on.
 *
 *  NODE_ENV is inlined at build time by Next.js and esbuild (same
 *  as SENTRY_RELEASE — see above), so this constant evaluates to
 *  a literal `true` / `false` in the built artifacts, not a real
 *  runtime env read.
 *
 *  NOTE: serwist's SW bundling forces NODE_ENV=production
 *  regardless of context, so the SW uses a hostname-based check
 *  inline rather than this constant. See src/app/sw.ts. */
export const SENTRY_ENABLED = process.env.NODE_ENV === "production";
