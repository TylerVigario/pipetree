# Copilot instructions — pipetree

Operations platform for crossbore CCTV pipe inspection: operators enter
typed inspection data in the field; the system derives a live
infrastructure graph ("pipe tree"); PMs resolve problems inline on that
graph. Root `CLAUDE.md` carries the working vocabulary; `docs/` holds
the target-state specs (source of truth for semantics).

## Code review — deliberate contracts, not defects

The items below are documented, intentional design choices. Do not
raise review comments proposing to "fix" them; comment only if a change
violates one of them.

1. **Spec-ahead-of-code is intentional.** `docs/` describes target
   state and may be ahead of the code (e.g.
   `docs/platform/api-conventions.md` lists upload routes as
   service-token-accepting while the code gates session-only — a
   queued feature, not drift). Don't flag doc/code mismatches as bugs
   when the doc marks target state.
2. **Audit payloads are deliberately untyped snapshots.** Event
   payload row schemas use `z.unknown()`, and `Event.payloadVersion`
   exists but is unused — both deliberate, pending future design
   work. Audit freezes what-was; do not propose validating audit
   history against live schemas or "using" payloadVersion ahead of
   that work.
3. **Toolchain pins track deliberate policies.** `@types/node` tracks
   the production runtime major (node-24), not npm `latest`.
   TypeScript stays 6.x until typescript-eslint peers admit 7.
   `packageManager` pins npm via Corepack; lockfile changes go
   through clean-slate regeneration (`lockfile:regen`) so linux-x64
   prebuilds keep their `libc` selectors.
4. **Election is pure query-time derivation.** There is no stored
   `elected` flag and no write-time election. Never suggest persisting
   election state or moving it out of the pipe-tree query layer.
5. **Closed sets are Postgres enums, not lookup tables.** Values +
   labels + behavioral metadata live in `src/lib/enum-metadata.ts`;
   adding a value is a schema migration, not a seed insert. Don't
   propose lookup tables or string literals for enum values.
6. **Completion math ignores questionable results on purpose.** Only
   `success` (or PM-accepted) entries form graph edges ("only success
   counts"). Don't propose surfacing unsuccessful work inside the
   completeness checks — that's a PM-review concern handled elsewhere.
7. **Commit/PR type encodes release impact, not change nature.** Only
   `feat`/`fix`/`revert` release. A bug fix inside CI infrastructure is
   `ci:`, not `fix(ci):`. Don't suggest "correcting" types that were
   chosen for release semantics.
8. **There is no per-submission data-verification workflow.** The pipe
   tree is the review surface; the Review tab is video-file receipt
   only. Don't propose adding verification checkboxes back.
9. **The server owns the timezone.** Operators enter civil time; the
   server resolves it to the stored instant. Don't propose client-side
   zone math or exposing a client timezone env var.
10. **No `develop` branch; trunk + short-lived integration branches.**
    Don't propose long-lived branch strategies.

## Code review — where to focus

High-value findings in this repo's history have been: authorization
gaps on new routes (IDOR via unscoped lookups), error-classification
paths that silently swallow terminal errors, race conditions around
create/complete/delete claims, response bodies inconsistent with what a
transaction actually wrote, and audit events whose payload shape drifts
from the canonical `{ before, after }` envelopes. More of that;
severity over volume. Skip style commentary — Prettier and ESLint are
enforced in CI and their configs are the arbiter.
