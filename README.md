<h1 align="center">Pipetree</h1>

<p align="center">
  Operations platform for crossbore CCTV pipe inspection. Operators enter typed field data. The system derives a live infrastructure graph. PMs resolve problems inline on the graph.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: AGPL-3.0-or-later" src="https://img.shields.io/badge/license-AGPL--3.0--or--later-blue.svg"></a>
  <a href="https://github.com/Vigario-Technology-Solutions/pipetree/actions/workflows/ci.yml"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/Vigario-Technology-Solutions/pipetree/ci.yml?branch=main&label=CI"></a>
  <a href="package.json"><img alt="Node 24.x" src="https://img.shields.io/badge/node-24.x-brightgreen.svg"></a>
  <a href="https://www.typescriptlang.org/"><img alt="TypeScript" src="https://img.shields.io/badge/typescript-6.x-3178c6.svg"></a>
  <a href="https://www.conventionalcommits.org/"><img alt="Conventional Commits" src="https://img.shields.io/badge/commits-Conventional-fe5196.svg"></a>
</p>

---

## Table of contents

- [What it is](#what-it-is)
- [Status](#status)
- [Why open source, why AGPL](#why-open-source-why-agpl)
- [The shape of the product](#the-shape-of-the-product)
- [Architecture](#architecture)
- [Quick start](#quick-start)
- [Documentation](#documentation)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [Security](#security)
- [License](#license)

## What it is

Pipetree is the field-data and review surface for a crossbore CCTV pipe inspection operation. A crew runs camera equipment — truck-mounted crawlers and push cameras — through sewer mainlines and laterals to verify that no gas line, fiber, or other utility has been bored through the sewer. Each crew turns in a daily submission; pipetree turns those submissions into a graph of the inspected infrastructure and surfaces the work that's still incomplete.

The system is built around one principle: **the data is the graph.** There is no `Pipe` model in the database, no CAD import, no pre-defined segments. As operators log inspections, segments connect into chains, chains group by address, and completeness is computed from the actual run data. Delete an entry and the tree updates. Reroute a lateral and it reflows.

## Status

**Public source as of 2026.** This codebase was developed proprietarily through May 2026 and is released under AGPL-3.0-or-later. It is not a hosted product, has no signup page, and ships no commercial support tier. Self-hosting works (the deployment contract is real and documented), but every assumption — URL structure, lookup taxonomies, photo-slot requirements — is tuned to the specific way a crossbore CCTV operation runs.

**Provided as-is, not actively supported.** Pipetree is a passion project — open for reading, forking, and self-hosting, but the issue tracker and discussions are turned off, and pull requests may sit unreviewed or go unaddressed. If you need something changed, the AGPL gives you everything required to change it: fork it, patch it, run it.

**Not for you if** you need a turnkey SaaS for utility inspection, a multi-tenant offering, or first-class support for non-crossbore work (mainline rehab, point repairs, manhole rehab, etc.). The architecture would extend, but nobody's done it.

## Why open source, why AGPL

Stallman's instinct was right: software freedom belongs to the user, not the redistributor. The original GPL got 95% of the way there — but it predates the SaaS era. AGPL is the version of that instinct updated for a world where the dominant way to ship modified software isn't to redistribute a binary, it's to host a service.

[§13 of the AGPL](https://www.gnu.org/licenses/agpl-3.0.html#section13) ("Remote Network Interaction") closes the loophole: if you modify pipetree and run the modified copy as a service, the people using the service get the source. MIT/Apache would let a competitor fork pipetree, host modifications, and never publish anything back. That's the extractive default for open source in the SaaS era. Tired of that being the default. Reciprocity should run both ways.

If you don't intend to host a modified copy, AGPL is no different from GPL — install it, use it, hack on it for yourself.

## The shape of the product

Three load-bearing ideas that everything else hangs off of:

**Topology and completeness are two axes, not one.** A run with `success` or `questionable` result both contribute to the topology graph (so the operator and PM can see the network), but only `success` runs (or `questionable` runs that a PM has explicitly Accepted) confirm an endpoint for completeness. A lateral can be visible and unproven at the same time, and the UI says so. See [`result-code-semantics.md`](docs/pipe-tree/result-code-semantics.md).

**The pipe tree is derived, not stored.** No `Pipe` table. The query layer in [`src/lib/infrastructure/pipe-tree/`](src/lib/infrastructure/pipe-tree/) computes the graph on every read from `SubmissionEntry` rows and `Tap` rows. Election (which of N runs is canonical?) is pure query-time logic — newest `createdAt` in scope wins, no flag stored, no write-side pre-computation. This means there's never a sync bug between "the data" and "the derived graph"; they're the same thing. See [`election.md`](docs/pipe-tree/election.md).

**The pipe tree IS the PM review surface.** There used to be a per-submission "data verified" workflow where a PM clicked through every submission and checked it off. That's gone. The Project Detail page shows the same graph the operator sees, annotated with action tags (`Needs cleanout`, `Needs jetting`, `Orphaned branch`, `Unlinked`, `Access escalation`), and a PM clears them inline. Accept flips a questionable run to success. Reject takes a wrong run out of the election pool so the next-newest wins. The audit log preserves every change. See [`pm-review-process.md`](docs/pipe-tree/pm-review-process.md).

A few of the smaller decisions worth calling out:

- **Operators don't get input gates, they get suggestions and warnings.** Bad data is a PM-review concern, not a submission blocker. Anomaly warnings (e.g., a tap GPS that's 1000 ft from its siblings) surface in amber/red without blocking save.
- **Two-layer persistence.** Drafts live in their own table as loose JSON. Auto-save every 2 seconds, JSON-diff dedup, cross-device sync via WebSocket transport. Drafts finalize into typed `SubmissionEntry` rows atomically on Save.
- **Photo slots, not photo piles.** Entries declare typed photo slots (`usa_marks`, `access_point`, …) with per-entry-type requirements. Operators see the slots they need for *this* entry. Slot requirements enforced at submission time.
- **Closed dev-controlled sets are Postgres enums, not lookup tables.** Every closed set (`AccessPointType`, `ResultCode`, `PipeType`, `QcStatus`, `EntryType`, `AccessOutcome`, …) is a native Postgres enum defined in `prisma/schema.prisma`. Application code imports the enum + its display labels + any per-value behavioral metadata from [`src/lib/enum-metadata.ts`](src/lib/enum-metadata.ts). Adding a new value is a schema edit plus a migration — not a seed entry. The only seed surface that remains is the singleton `Settings` row in `prisma/seed/`; dev users live in a separate idempotent script (`npm run db:seed:users`).
- **Wrong-once trumps right-many on carryforward.** New entries pre-fill from the previous entry — but only for fields where being wrong costs the operator nothing. Address carries as a unit; pipe system carries as a session preference; lateral IDs and access point IDs do not carry. See [`carryforward.md`](docs/entry/carryforward.md).

## Architecture

Deliberately boring. One Next.js process, one Postgres database, one Linux host. No broker, no queue, no background-worker daemon — scheduled work is per-domain CLI subcommands the app ships, and prod runs them on systemd timers.

| Layer | Choice |
|---|---|
| App | Next.js 16 (App Router) on a custom server entrypoint (WebSocket upgrade + graceful shutdown), React 19, TypeScript 6 |
| UI | Tailwind 4 + shadcn/ui. No runtime CSS-in-JS, no design-token framework |
| Data | PostgreSQL, Prisma 7 on the `PrismaPg` adapter, Zod 4 at API edges |
| Auth | better-auth (sessions) + service tokens (machines), both dispatched through `getApiContext` |
| Geo | Google Places (server key) + Maps JS API via `@vis.gl/react-google-maps` (referrer-locked client key) |
| Media | `libheif-js` decodes HEIC on the client, `sharp` re-encodes to JPEG on the server, local disk storage |
| Email | React Email templates rendered through Nodemailer |
| PWA | Serwist 9 service worker (immutable-chunk caching, visibility-aware updater) |
| Deploy | RPM-as-artifact on Fedora + systemd. Build and sign from a tagged commit via `packaging/pipetree.spec`, serve from your own dnf repo. See [`docs/deployment.md`](docs/deployment.md) |

## Quick start

```bash
git clone https://github.com/Vigario-Technology-Solutions/pipetree.git
cd pipetree

# Node 24 via fnm (or your manager of choice — .nvmrc pins the version)
fnm use

npm ci
cp .env.example .env  # .env is the supported path; see .env.example header for why

# Schema + seed lookups + dev users + a sample project
npx prisma migrate deploy
npm run db:seed
npm run db:seed:users
npm run db:seed:riverdale

# Full prod-parity dev server (Next + WebSocket transport + service worker)
npm run dev
```

Then [http://localhost:3000](http://localhost:3000), sign in as `admin` / `password` (or `manager` / `operator` / same password). Use `npm run dev:fast` for a faster Turbopack-only dev mode that drops the custom server and service worker — quicker startup, but realtime + PWA are off.

## Documentation

The full spec set lives in [`docs/`](docs/) and is the source of truth for behavior. The README gestures; the specs define. The [docs index](docs/README.md) walks them in lifecycle order (Input → Primitives → Lifecycle → Query → Synthesis → Platform).

A few entry points by question:

| If you want to understand… | Read |
|---|---|
| What goes in the database when an operator saves an entry | [`entry/entry-storage.md`](docs/entry/entry-storage.md) |
| When an address is considered "done" | [`pipe-tree/addresses-topology-completeness.md`](docs/pipe-tree/addresses-topology-completeness.md) |
| What each PM action does and what state it leaves things in | [`pipe-tree/pm-review-process.md`](docs/pipe-tree/pm-review-process.md) |
| How taps and inspection entries get matched into laterals/branches | [`pipe-tree/addresses-laterals-branches.md`](docs/pipe-tree/addresses-laterals-branches.md) |
| What the result codes mean and when each fires | [`pipe-tree/result-code-semantics.md`](docs/pipe-tree/result-code-semantics.md) |
| How a deploy actually happens | [`docs/deployment.md`](docs/deployment.md) |

Specs render to double-sided, cover-sheeted PDFs via `npm run docs -- <slug>` (typst-based, no pandoc).

## Roadmap

The direction the maintainer is building toward, on no particular timeline:

- **Mainline manhole review** — chain termini + internal junctions surfaced as PM review candidates with explicit resolutions (`dead_end`, `out_of_scope`, `top_of_line`, `junction_confirmed`, `follow_up_operator`, `investigate_scheduled`)
- **First-class Un-Accept** — undo an Accept as a distinct PM action, not a manual `resultCode` edit
- **Reject honors election** — QC-rejected entries should drop out of the election pool entirely (today the pool still sees them)
- **Edit after lock** — PM+ edit path for locked submissions, with automatic election re-run on segment-key changes
- **Operator hit lists** — directed start-of-day tasking, replacing the blank-form experience
- **Client QC loop** — clients flag work to redo; PM re-elects success → unsuccessful with one click, segment lights up as `Needs reinspection`
- **Scope tracking** — client-provided scope list/map; percent-complete against scope rather than against discovered work
- **Project map overlay** — mainline segments drawn on the map at footage marks
- **Cross-project action inbox** — every action tag across every active project in one prioritized view
- **Analytics** — throughput trends, completion rate curves, QC rejection rates over time

## Contributing

Pipetree is developed in the open but is not actively soliciting contributions — the issue tracker and discussions are off, and pull requests may go unaddressed (see [Status](#status)). If you send one anyway, [CONTRIBUTING.md](CONTRIBUTING.md) covers dev setup, branch naming (`<type>/<slug>`), [Conventional Commits](https://www.conventionalcommits.org/) (Angular type set; only `feat` / `fix` / `revert` bump), PR process, and the code-style + testing baseline. Forking is first-class: the AGPL keeps every fork's users whole.

## Security

Found a security issue? **Don't open a public issue.** See [SECURITY.md](SECURITY.md) for the private-disclosure process and supported-versions policy.

## License

Pipetree is licensed under the [GNU Affero General Public License v3.0 or any later version](LICENSE). The full license text is in [`LICENSE`](LICENSE); a values-first explanation of why this license is in [Why open source, why AGPL](#why-open-source-why-agpl) above.

The short version of what AGPL-3.0-or-later means for you:

- **You can** use, modify, and distribute pipetree.
- **You must**, if you distribute modifications OR run a modified copy as a network service, make your modifications available under the same license.
- **You must** preserve copyright notices and the license file.

Copyright © 2025-2026 Tyler Vigario / Vigario Technology Solutions.
