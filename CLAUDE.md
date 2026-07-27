# CLAUDE.md

Context Claude Code needs at the start of every conversation to work effectively on this codebase. Vocabulary + guardrails + canonical paths. Everything else is discoverable via grep/glob — don't duplicate here.

See `README.md` for the feature showcase and design rationale.

## What this is

Operations platform for crossbore CCTV pipe inspection. Operators enter typed inspection data in the field. The system derives a live infrastructure graph from those entries. PMs resolve problems inline on that graph.

## Core vocabulary

- **Submission** — one operator's daily log for one project. Statuses: draft → submitted → locked. Has audit trail and attached files (map, JSA, photos).
- **Entry** — an individual item within a submission. Ten types, all in a single wide `SubmissionEntry` table (~40 nullable columns):
  - **Inspections** (polymorphic by `pipeType`): `mainline`, `lateral`, `branch`
  - **Action entries**: `customer_access`, `jetting_request`, `jetting`, `cleaning`, `cleanout_request`, `cleanout_install`, `traffic_control_request`, `repair_request`, `note`
- **Draft** — loose JSON form state in `DraftEntry` table. No FK constraints, no validation. Auto-saves every 2s with JSON-diff dedup. Finalizes into a typed `SubmissionEntry` on Save.
- **Pipe tree** — the derived infrastructure graph. **NOT a stored model.** Computed from inspection entries + taps. Query layer in `src/lib/infrastructure/pipe-tree/` (a directory, not a single file).
- **Tap** — row in the `Tap` table representing a connection point discovered during an inspection. Carries address + lat/lng + lateralId/branchId + location (footage along the parent run).
- **Segment-key** — identity of a physical pipe segment.
  - **Directional**: `fromType:fromId → toType:toId` (order matters). Used by lateral / branch election.
  - **Normalized**: same but direction-agnostic (lexically sorted). Used by mainline election (via `normalizeSegmentKey`) and for "same physical pipe" comparisons across tiers.
  - Laterals/branches additionally scope by `houseNumber|streetName|building|lateralId[|branchId]`.
- **Election** — per `(project, pipeType, pipeSystem, segment-key, isContinuation)`, exactly one inspection entry is the canonical run (`elected = true`). **Newest `createdAt` wins.** Scope-key shape differs by tier: **lateral/branch** uses the directional segment-key (forward and reverse elect separately — up to four canonical entries per physical segment), **mainline** uses the normalized segment-key (forward and reverse share one bucket — up to two canonical entries). Originals and continuations are always in different buckets. Pure query-time derivation; see [`docs/pipe-tree/election.md`](docs/pipe-tree/election.md).
- **Accept** — PM action that flips a questionable entry's `resultCode` to success. `PATCH /api/entries/[entryId]/accept`. Audited as an edit.
- **Diagnostic groups** — six PM-action-equivalence buckets that collapse the granular `AddressDiagnosticKind` / `MainlineSegmentDiagnosticKind` taxonomy on the project detail page tabs for row scanability: `Conflicting`, `Unlinked`, `Reach failure`, `Continuation issue`, `Not inspected`, `Pending review`. Mapping defined in [`src/lib/addresses/diagnostic-labels.ts`](src/lib/addresses/diagnostic-labels.ts) (`ADDRESS_KIND_TO_GROUP`, `MAINLINE_SEGMENT_KIND_TO_GROUP`). Severity-colored row chips + tab header rollups use this grouping; tooltips enumerate the underlying kinds. The address-detail Issues section keeps per-kind rendering for drill-in. Spec: [`docs/pipe-tree/project-detail-page.md`](docs/pipe-tree/project-detail-page.md) "Diagnostic chip collapse".
- **Sidecar action chips** — interactive entry points for sidecar action records (open `cleanout_request`, `jetting_request`, qualifying `customer_access` escalation) rendered on a separate chip strip from the diagnostic groups. They're action-tracker bookkeeping, not pipe-tree topology errors.
- **Completion checks (address-side)** — the pipe-tree query layer runs two independent checks per address, not one. See [`docs/pipe-tree/addresses-topology-completeness.md`](docs/pipe-tree/addresses-topology-completeness.md).
  - **Foundation connection**: every building in the roster reaches F from M via the inspected network. Graph reachability in `reachesFoundation` (helpers.ts). Failures emit `foundation_not_reached` diagnostics.
  - **Full trace**: every lateral AND every branch owned by the address (same-address, inbound, outbound, tap-declared) reaches a real terminal. Failures emit per-child `*_not_inspected` / `*_endpoint_not_reached` diagnostics.
  - **Diagnostic surface**: `AddressStatus.diagnostics: AddressDiagnostic[]` + `diagnosticCounts` + `status` + `statusDescription` is the single read-source. No more `foundationsConnected` / `fullyTraced` / `unlinked` booleans. See [`docs/pipe-tree/addresses-topology-completeness.md`](docs/pipe-tree/addresses-topology-completeness.md) "Address-level diagnostic surface".
  - **Authoritative primitive**: `getAddressStatuses` in `src/lib/infrastructure/pipe-tree/addresses.ts` is the canonical per-address view. It owns roster derivation, both checks, branch routing, unlinked/conflict detection, and diagnostic emission.
- **Only success counts** — completion math ignores questionable entries. Only elected entries with effective state `accepted` form edges in the reachability BFS, and only `complete` lateral/branch statuses satisfy the full-trace check. PMs clear questionable by Accept-ing (sets `qcStatus = QcStatus.accepted`, overrides effective state to `accepted` without touching the operator's `resultCode`) or Reject-ing the wrong entry (filtered before election → next non-rejected sibling wins automatically). There's no "Elect" action — re-election is an emergent effect of Reject. Topology filter runs first — unsuccessful and QC-rejected entries don't exist to the checks at all.
- **The pipe tree IS the review surface.** There is no per-submission "data verified / map updated" verification workflow anymore. The Review tab on the project page is reduced to a video-file-receipt checklist — confirming each flagged entry's video file landed. Everything else happens inline via action tags on the Mainline / Addresses tabs.

## Key paths

```text
src/
├── app/
│   ├── (dashboard)/projects/[id]/       # Project detail + tabs
│   │   ├── page.tsx                      # Server component, fetches everything
│   │   ├── mainline-tab.tsx              # Mainline segments + action tags
│   │   ├── addresses-tab.tsx             # Per-address view + action tags (incl. OrphanedBranchPanel)
│   │   ├── pipe-tree-view.tsx            # Shared helpers: StatusDot, LateralDetail, MainlineEntries, PhotoStrip, AcceptButton, deriveAddressGroups
│   │   ├── infrastructure-map.tsx        # Linear spine graph visualization
│   │   └── completion-map.tsx            # Google Maps pins
│   ├── (dashboard)/submissions/[id]/    # Submission editor
│   │   ├── submission-editor.tsx         # Orchestrator (draft lifecycle, carryforward)
│   │   ├── entry-form.tsx                # Per-entry form (getEntryDefaults, house number display)
│   │   ├── entry-detail.tsx              # Read-only entry view (DB-driven labels)
│   │   ├── entry-summary.tsx             # Compact one-line entry summary (DB-driven labels)
│   │   ├── entry-attachments.tsx         # Per-entry attachment modal (camera + browse split inputs; image + PDF)
│   │   ├── entry-picker-modal.tsx        # Kind-selection modal (responsive, search + static grouping)
│   │   ├── submission-map.tsx            # Interactive hybrid map modal (satellite + house numbers)
│   │   ├── house-number-display.tsx      # Fullscreen house number for video identification
│   │   ├── use-access-point-ids.ts       # Hook: from/to access point ID suggestions
│   │   ├── use-pipe-ids.ts               # Hook: lateral/branch ID suggestions
│   │   ├── use-attachment-slot.ts        # Hook: shared upload mechanics for entry-attachments + attachments-step
│   │   ├── use-change-stream.ts          # Hook: delta-poll transport (since cursor → /changes endpoint)
│   │   ├── use-draft-entry-form.ts       # Hook: draft auto-save + baseline tracking
│   │   └── attachments-step.tsx          # Submission-level file uploads (map, JSA, docs)
│   ├── api/entries/[entryId]/
│   │   ├── accept/route.ts               # PM Accept (questionable → success)
│   │   └── qc/route.ts                   # Reactive QC status
│   ├── api/projects/[id]/
│   │   ├── access-point-ids/route.ts     # ID suggestions for from/to access points
│   │   └── pipe-ids/route.ts             # ID suggestions for lateralId/branchId
│   ├── api/submissions/[id]/
│   │   ├── submit/route.ts               # Finalize submission (validates map, entries, drafts)
│   │   ├── {type}/route.ts               # POST <type> entry — 20 typed endpoints, see docs/entry/entry-api-surface.md
│   │   ├── {type}/[entryId]/route.ts     # PATCH/DELETE per-type — segment-key edits re-bucket on next read (election is query-time)
│   │   └── drafts/[draftId]/route.ts     # PATCH draft + POST finalize
│   └── sw.ts                             # Serwist service worker
└── lib/
    ├── infrastructure/
    │   ├── pipe-tree/                    # Query layer (directory)
    │   │   ├── mainline.ts                # getMainlineSegments
    │   │   ├── laterals.ts                # getLateralStatuses (returns { laterals, orphanedBranches })
    │   │   ├── addresses.ts               # getAddressStatuses, deriveBuildingRoster — the authoritative per-address primitive
    │   │   ├── completion.ts              # getProjectCompletion
    │   │   ├── helpers.ts                 # reachesAnyTarget / reachesFoundation (graph BFS), deriveCompletionStatus, TERMINAL_TYPE_IDS, FOUNDATION_TARGET_TYPE_IDS, lateralKey
    │   │   └── types.ts                   # MainlineSegment, LateralStatus, BranchStatus, AddressStatus, BuildingStatus, BranchTap, EntryPhoto
    │   ├── project-actions.ts            # Sidecar: cleanout/jetting/CA keyed by address
    │   └── project-pace.ts               # Throughput + days-remaining calcs
    ├── auth/
    │   ├── api-auth.ts                   # getApiContext (session + service token dual auth)
    │   └── guards.ts                     # unauthorized, forbidden, canAccessOwn
    ├── enum-metadata.ts                 # Closed-set enum re-exports + Label / Meta / grouping maps (single source of truth for every dev-controlled set)
    ├── db.ts                            # Prisma client singleton (PrismaPg adapter)
    ├── audit.ts                         # auditSubmission, auditEntry
    ├── address-utils.ts                 # normalizeStreet
    └── access-points/access-points.ts   # formatAccessPointById + MAINLINE/LATERAL type lists (reads from AccessPointTypeMeta)

prisma/
├── schema.prisma
├── seed/                                # Settings singleton only (every lookup table converted to enums and attachment policy tables collapsed to code-side maps)
│   ├── index.ts                         # Runner
│   └── settings.ts                      # Settings singleton
└── migrations/                          # Schema + one-shot data migrations only
```

## Spec docs

Target-state specs live under [`docs/`](docs/) — split into `entry/` (operator input side), `pipe-tree/` (derived infrastructure + PM side), and `platform/` (auth, files, API conventions, service tokens). They're the source of truth for vocabulary and semantics — grep here before guessing at behavior. User edits them directly to form opinions; treat them as reference, not artifacts to maintain reflexively.

**Pipe tree + PM side ([`docs/pipe-tree/`](docs/pipe-tree/)):**

- [`addresses-topology-completeness.md`](docs/pipe-tree/addresses-topology-completeness.md) — rules for when an address is done. Foundation-connection + full-trace checks, access point classification, orphan resolution, branch building tags, cross-address branches, composite proof.
- [`addresses-topology-examples.md`](docs/pipe-tree/addresses-topology-examples.md) — case-by-case worked walkthroughs for the rules above (test-oracle style).
- [`mainline-completeness.md`](docs/pipe-tree/mainline-completeness.md) — chain graph, manhole review, topology vs quality axes on the mainline side. Mostly aspirational; PM review workflow not yet implemented.
- [`election.md`](docs/pipe-tree/election.md) — query-time election primitive. Newest `createdAt` in scope wins; shared by every completeness model.
- [`status-diagnostics.md`](docs/pipe-tree/status-diagnostics.md) — the `Status<V, K>` / `Diagnostic<K>` primitive. Every entity (Address, Lateral, Branch, Segment) implements the same status + typed-diagnostics shape. Industry lineage: Kubernetes conditions + LSP diagnostics.
- [`continuation-pairing.md`](docs/pipe-tree/continuation-pairing.md) — segment-level pairing primitive producing `SegmentStatus`. When does a segment provide an edge? Shared by address and mainline completeness.
- [`result-code-semantics.md`](docs/pipe-tree/result-code-semantics.md) — operator result codes + topology-vs-completeness distinction. PM-aware effective state matrix is in pm-review-process.md.
- [`pm-review-process.md`](docs/pipe-tree/pm-review-process.md) — per-entry PM actions (Accept, Elect, Edit, Reject, Reopen, Flag, Re-inspect) and the canonical 11-row qcStatus × resultCode effective-state matrix.
- [`addresses-laterals-branches.md`](docs/pipe-tree/addresses-laterals-branches.md) — tuple-matching rules binding `SubmissionEntry` and `Tap` rows together. Load-bearing for seed / import / query-layer work.
- [`address-detail-page.md`](docs/pipe-tree/address-detail-page.md) — per-address drill-down page sections, tabs, URL routing.
- [`project-completion.md`](docs/pipe-tree/project-completion.md) — project-level rollup math + pace.

**Operator input side ([`docs/entry/`](docs/entry/)):**

- [`entry-storage.md`](docs/entry/entry-storage.md) — DB schema (CTI children + Property aggregate), I/O shape, write/read layers, CTI discipline.
- [`entry-api-surface.md`](docs/entry/entry-api-surface.md) — typed per-type POST / PATCH / DELETE endpoints + submit validation gates.
- [`entry-form.md`](docs/entry/entry-form.md) — entry types, per-type field visibility, defaults, FK-id-end-to-end contract. Categorizes entries as Inspection / Request / Resolution / Note.
- [`entry-picker.md`](docs/entry/entry-picker.md) — kind-selection modal: container, layout, search + static grouping, keyboard.
- [`carryforward.md`](docs/entry/carryforward.md) — what data carries from the previous entry when adding a new one. Principle: **wrong-once trumps right-many** — only carry fields where being wrong costs nothing. Per-type rules, what never carries.
- [`photo-capture.md`](docs/entry/photo-capture.md) — upload contract, slot system + requirements, draft → entry reassignment, optimistic update + content-aware sync rule.
- [`access-point-scoping.md`](docs/entry/access-point-scoping.md) — how the access-point ID suggestion dropdown derives its list. Principle: **address is the only filter** — no pipe-type, building, or entry-type scoping past the address boundary. Covers both `/access-point-ids` and `/pipe-ids` endpoints.
- [`multi-device-editing.md`](docs/entry/multi-device-editing.md) — polling + nested-path field-level optimistic locking + conflict modal contract.

**Platform ([`docs/platform/`](docs/platform/)):**

- [`auth.md`](docs/platform/auth.md) — session strategy, role system, password / CSRF / rate-limit posture.
- [`service-tokens.md`](docs/platform/service-tokens.md) — machine identity for the truck workstation companion app. Currently bypass-everywhere; target is scoped `/api/ingest/*`.
- [`api-conventions.md`](docs/platform/api-conventions.md) — error shape, pagination, filtering, status codes, naming.
- [`file-storage.md`](docs/platform/file-storage.md) — on-disk path layout, image variants, file serve route, lifecycle.

## Closed dev-controlled enums

Every closed dev-controlled set is a Postgres enum — the lookup-table era is over. Values + display labels + per-enum behavioral metadata live in [`src/lib/enum-metadata.ts`](src/lib/enum-metadata.ts):

- Plain `<Enum>Label` map: `EntryTypeLabel`, `SubmissionStatusLabel`, `FileTypeLabel`, `PipeTypeLabel`, `QcStatusLabel`, etc.
- `<Enum>Meta` map (behavioral fields that used to live as lookup columns): `AccessPointTypeMeta` (label + `requiresId` + per-pipe / per-system applicability), `AttachmentCategoryMeta` (label + description + scope), `AuditActionMeta` (source: user / system), `EntryTypeMeta` (tier-collapsed category: inspection / jetting_request / etc.).
- Tiny lookup helpers where consumers actually need a flat subset list, e.g. `entryTypesByCategory(category)`.

Adding a new enum value is a schema edit + migration, not a seed insert. Form state holds enum literals end-to-end; the UI renders labels via the `<Enum>Label` maps.

## Entry write paths

Three write paths exist; election is **not** a write-time operation — it's pure query-time derivation (`markElected` in laterals.ts, inline in mainline.ts). Newest `createdAt` in scope wins; the elected flag is never stored.

1. **POST `/api/submissions/[id]/entries`** — direct create + audit row.
2. **PATCH `/api/submissions/[id]/entries/[entryId]`** — update + audit row.
3. **POST `/api/submissions/[id]/drafts/[draftId]`** — draft finalize. Wraps create + audit in a single `prisma.$transaction`.

Form state holds enum literals + FK IDs end-to-end — no string-name intermediaries. Cleaning methods, surface types, and the other closed sets render via their `<Enum>Label` map from [`src/lib/enum-metadata.ts`](src/lib/enum-metadata.ts), not hardcoded option lists. Street names normalized via `normalizeStreet()` before DB write.

## Auth

- **Roles**: `admin` > `manager` > `operator` (the `UserRole` enum — there is no `viewer`). Admin+Manager = "PM+".
- **Dual auth**: better-auth session for humans, service tokens for automated callers. `getApiContext(request)` handles both and returns `{ source: "session" | "service", userId, role }`.
- **PM-only endpoints** (accept, qc, verify, edit-after-lock): restrict to `ctx.source === "session" && ["admin", "manager"].includes(ctx.role)`. Service tokens cannot perform PM actions even if scoped.
- **Admin means full access, including on their own row.** See `docs/platform/auth.md` "Admin access" for the full rule.

## Commands

```bash
npm run dev                       # Turbopack dev
npm run build                     # Production build (Next + Serwist, no standalone tracer)
npm run typecheck                 # tsc --noEmit
npm run lint:fix                  # ESLint + markdownlint autofix (umbrella over lint:js:fix + lint:md:fix)
npm run format:fix                # Prettier autofix
npm run db:migrate                # prisma migrate deploy
npm run db:seed                   # `prisma db seed` (runs `npx tsx prisma/seed/index.ts` per prisma.config.ts) → writes the singleton Settings row if missing. Dev-side wrapper; prod invokes the built bundle (`bin/seed.js`) directly via the pipetree-seed.service unit. The seed itself is required in every environment after migrate.
npm run db:seed:users             # Dev users + trucks (admin / manager / operator, password "password"). Idempotent.
npm run db:seed:riverdale         # Riverdale dev scenario (project + 9 submissions + 79 entries). Wipes existing project data.
npm run db:seed:spec-coverage     # Spec-taxonomy coverage scenario for manual pipe-tree verification.
npm run docs -- <slug>            # Render docs/**/<slug>.md to docs/print/<slug>.pdf via typst
npm run email:dev                 # Email template preview (port 3001)
```

## Code style & conventions

- Prettier: 100 col, double quotes, trailing commas, semicolons
- ESLint flat config with type-aware rules
- Husky hooks: `pre-commit` runs `lint-staged` + `typecheck` + `test`; `commit-msg` runs `commitlint`
- **Path aliases**: `@/*` → `src/*`, `@generated/*` → `generated/*` (Prisma client output)
- **Backlog** lives in the maintainer's tracker, outside this repo (this repo's issue tracker is off). Do NOT create local backlog files.

## Git + PR workflow

Hard rules. Violating any of these has produced concrete damage in this repo's history.

- **No direct commits to `main`.** Always branch first. `git branch --show-current` before any commit; if main, `git checkout -b <type>/<slug>` first.
- **Linear-only main, no force-push.** Rebase is the workflow. If a pull created a merge commit, fix it (reset + rebase + re-apply). **Nothing lands directly on main** — the `main-protection` ruleset (committed at `.github/rulesets/main-protection.json`, no bypass actors) requires a PR + green `quality` / `Build` / `Validate PR title` + an up-to-date branch, and blocks force-push and deletion. The release version bump is a PR like everything else. Rulesets are per-repo GitHub-side config that disappears silently if the repo is recreated — if this repo ever moves, re-apply both files in `.github/rulesets/`.
- **Conventional Commits — Angular type set** (per `.commitlintrc.js`): `feat`, `fix`, `refactor`, `perf`, `revert`, `ci`, `build`, `docs`, `test`, `chore`. **Only `feat`, `fix`, `revert` bump versions.** Everything else is no-release. Per `cliff.toml`.
- **Type = release impact, not change-nature.** A bug FIX inside CI infrastructure is `ci:` (no release), not `fix(ci):` (would bump patch). The type carries "does this ship to users"; the scope carries "where in the codebase." Past mistakes: `fix(ci): tighten pg_isready`, `refactor(ci): split monolithic gate` — both should have been `ci: …`.
- **PR titles MUST be conventional.** Squash-merge uses the PR title as main's commit message. A non-conventional PR title pollutes main + breaks the release pipeline that walks conventional commits to drive bumps. Enforced by `.github/workflows/pr-title.yml`.
- **Branch names match `<type>/<slug>`.** Same type vocabulary as commitlint. Enforced by `.husky/pre-push`.
- **Never force-push a closed PR's branch.** GitHub locks reopen with "branch was force-pushed or recreated" — permanent. If a force-push is needed, confirm the PR is currently OPEN first (`gh pr view <n> --json state`).
- **PR numbers are permanent.** When `gh pr reopen` / `gh pr edit` fails on the right PR, STOP and ask. Never fall back to `gh pr create` for the same body of work — that burns a PR number forever for a duplicate.
- **Empty commits drop on rebase-update.** `git commit --allow-empty` + GitHub's rebase-update silently drops the commit and auto-closes the PR. Use merge-update OR make the commit non-empty.

### Multi-PR series

A change that spans 2+ PRs (large refactor, multi-stage migration, paired code+spec work you want to review as one unit) needs deliberate handling so the series-as-shipped is what you tested, not the per-PR view. Per-PR green ≠ series-as-shipped green.

- **Series you can predict upfront**: branch `integration/<slug>` off `main`. Sub-PRs target the integration branch (not `main`). Each sub-PR still gets full CI via the `pull_request` trigger. The closing PR is `integration/<slug>` → `main` and is the release unit. `main`'s branch protection is unaffected — the integration-into-`main` merge goes through the same gate.

- **Series you can't predict upfront**: control the release boundary with commit type. Intermediate PRs in the series merge as `refactor:` / `chore:` (no version bump). The closing PR — the one that makes the series cohere — gets `fix:` / `feat:` and ships. Same "type = release impact" rule, applied at series granularity: a sub-PR that on its own would be `fix:` becomes `refactor:` when it's mid-series, because shipping mid-series ships an incoherent state.

Do NOT introduce a permanent `develop` branch. The ceremony (`develop` diverges from `main`, hotfixes need cherry-pick, double branch-protection, every release becomes a merge ritual) outweighs the benefit for a single-developer / single-prod shape. Integration branches are short-lived and per-series; `main` stays trunk.

## Environment

- **Dev**: Windows 11 + git-bash. Node via `fnm` (binary at `~/AppData/Roaming/fnm/node-versions/v25.9.0/installation`). PostgreSQL on localhost:5432. Single Google Maps key for both server + client.
- **Prod**: Fedora + systemd, RPM-as-artifact (built from a tagged commit via `packaging/pipetree.spec`; building, signing, and serving the RPM is operator territory outside this repo). See [`docs/deployment.md`](docs/deployment.md) for the deploy contract. Separate Google keys — server key (Places API) and client key (Maps JS API, referrer-locked).
- **Git config**: `pull.rebase=true` + `rebase.autoStash=true` set globally. No merge commits.
- **Package manager**: `packageManager: "npm@X.Y.Z"` in `package.json` is the source of truth, enforced via Corepack — Node's official mechanism for the field. Subtle gotcha: `corepack enable` does NOT install an npm shim by default; npm must be named explicitly (`corepack enable npm`), because npm ships bundled with Node. CI runs `corepack enable npm --install-directory "$HOME/.corepack-shims"` in the setup composite + prepends that dir to PATH (per nodejs/corepack#612 — corepack's overwrite of the toolcache-bundled npm symlink is unreliable, so we install to a dir we control). Dev side: `corepack enable npm` once per machine. Without enforcement, whichever npm ships bundled with the local Node patch wins, and lockfile-writer regressions can drift in.

## Guardrails — things that break correctness if ignored

- **Don't add election logic outside the query layer.** Election is pure query-time derivation (`markElected` in laterals.ts, inline in mainline.ts). There is no write-time election. Don't handwrite `elected` flags anywhere.
- **Don't treat questionable as success in completion math.** Only `resultCode === "success"` confirms the `to` endpoint. Continuations don't bypass this — each elects independently and pairs via the continuation-pairing rule.
- **Topology filter runs before the rule checks.** Unsuccessful and QC-rejected entries don't exist to the foundation-connection or full-trace checks at all — they're excluded in `laterals.ts` before the address layer ever sees them. Don't try to "show the operator their unsuccessful work" in the completeness surface; it's a PM-review concern handled elsewhere.
- **Read completion status from `AddressStatus.status` + `diagnostics`, not ad-hoc lateral loops.** If you're writing `group.laterals.every((l) => l.status === "complete")` somewhere in the UI, you're reimplementing the full-trace check wrong (it ignores per-building F, branch ownership, unlinked, conflicts). Ask `getAddressStatuses` and read the structured surface instead. No more boolean rollups — a consumer that needs "is this done" checks `status === "complete"`; a consumer that needs "why not" iterates `diagnostics`; a consumer that needs per-kind counts reads `diagnosticCounts`.
- **Branch taps attach to parent laterals via `entryId`, not address tuples.** A cross-address branch tap's `houseNumber`/`streetName` is the _destination_, not the parent. Matching by address would bind the tap to the wrong lateral (or nothing). See `entryToLateral` in `laterals.ts`.
- **Don't bring back per-submission data verification UI.** The pipe tree is the review surface. The Review tab stays scoped to video file receipt confirmation only.
- **Don't add columns to `SubmissionEntry` for state that the audit log already carries.** Example: no `clearedAt` for questionable resolution — the Accept flow flips `resultCode` and the `EntryAudit` row preserves history.
- **Don't force-push, amend, or merge-commit on `main`.** Rebase is the workflow. If a pull created a merge commit, fix it (reset + rebase + re-apply).
- **Don't use enum codes as strings.** Every closed dev-controlled set is a Postgres enum exported from [`src/lib/enum-metadata.ts`](src/lib/enum-metadata.ts) — write `EntryType.lateral_inspection`, `ResultCode.success`, `PipeType.mainline`, etc. Never inline the string literal, never reach for the old `ENTRY_*` / `PIPE_*` / `RESULT_*` numeric constants (gone).
