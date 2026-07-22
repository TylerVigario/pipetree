# CLI tooling

How CLI scripts are categorized, built, and shipped (or not shipped)
to prod. Built around the standard Node-CLI pattern: **one binary,
many subcommands**, dispatched by `commander`. Same shape as `prisma`,
`next`, `vitest`, `eslint`.

## Three classes

CLI scripts split by **runtime audience**. Each class has its own home
in the source tree and a different fate in the build.

### Dev-only — [`scripts/`](../scripts/)

Run via `tsx` during local development. Never shipped to prod and
nothing they produce reaches the tar.

| Script | Purpose |
|---|---|
| `dev/seed-users.ts` | Seed dev users + trucks (admin / manager / operator). Run via `npm run db:seed:users`. |
| `dev/seed-riverdale.ts` | Seed Riverdale dev scenario (project + 9 submissions + 79 entries). Run via `npm run db:seed:riverdale`. |
| `dev/seed-spec-coverage.ts` | Seed the spec-taxonomy coverage scenario for manual pipe-tree verification. Run via `npm run db:seed:spec-coverage`. |
| `print-doc.ts` | Render spec docs to PDFs in `docs/print/` for personal reading. Output committed to git for convenience but has no prod role — `docs/` is not part of the tar. |

### Build-time generation — also [`scripts/`](../scripts/) (output ships in tar)

Produce static assets that ride in the tar via the existing `public/`
copy step. Output is either committed to git (icons) or generated
fresh on every build (`prebuild`-hooked OpenAPI).

| Script | Output | When it runs |
|---|---|---|
| `generate-icons.ts` | `public/icons/*` | Manually, output committed |
| `generate-api-docs.ts` | `public/openapi.json` | Auto via `prebuild` |

These never become part of the prod CLI surface — they're build
infrastructure.

### Prod ops — [`src/cli/commands/`](../src/cli/commands/)

Subcommands of the single shipped binary. Live under `src/cli/` so
they sit alongside the app code they import from (`@/lib/db`,
`@/lib/auth`, etc.) and bundle cleanly. Organized by namespace so
related verbs sit together.

| Subcommand | Source | Purpose |
|---|---|---|
| `setup` | `src/cli/commands/setup/index.ts` | First-time (and incremental) env-file bootstrap — reads `.env.example`, auto-generates secrets, prompts for operator-provided values, writes systemd-ready `KEY=value` output. `--output PATH` is idempotent when PATH already exists. |
| `secret` | `src/cli/commands/secret/index.ts` | One-off hex secret generator for rotating individual keys without re-running full setup |
| `users:create` | `src/cli/commands/users/create.ts` | Create admin / manager / operator users (also bootstraps the first admin) |
| `users:list` | `src/cli/commands/users/list.ts` | List users (filterable by role, includes/excludes inactive, optional `--json`) |
| `users:delete` | `src/cli/commands/users/delete.ts` | Delete a user by id / username / email (cascades through owned records; confirmation required) |
| `images:generate` | `src/cli/commands/images/generate.ts` | Rebuild photo variants (`_opt`, `_thumb`) — used after image pipeline changes |
| `images:process-metadata` | `src/cli/commands/images/process-metadata.ts` | Backfill EXIF capture metadata for files uploaded before the metadata feature shipped |
| `notifications:dispatch` | `src/cli/commands/notifications/dispatch.ts` | Send any warning reminders + late notifications whose threshold has been crossed since the last run. Idempotent via `SentNotification` dedup. **Scheduled** — every minute. Safe to invoke manually. |
| `uploads:sweep` | `src/cli/commands/uploads/sweep.ts` | GC `UploadSession` rows past `expiresAt` (sessions abandoned mid-upload by lost devices). Idempotent — empty steady-state is a single indexed query. **Scheduled** — every 5 minutes. |
| `submissions:lock-overdue` | `src/cli/commands/submissions/lock-overdue.ts` | Lock submitted submissions that have been sitting unlocked past the 12h cutoff. Idempotent. Audited as `source: "system"`, null `userId` (audit action remains `AUTO_LOCKED` — describes the actor, not the trigger). **Scheduled** — hourly. |
| `files:sweep` | `src/cli/commands/files/sweep.ts` | Reap stale soft-deleted drafts (`DraftEntry.removedAt` past retention) and unlink orphaned file blobs in `$STORAGE_PATH` (files no longer referenced by any draft/entry). Idempotent. **Scheduled** — daily at 02:30. |
| `status` | `src/cli/commands/status/index.ts` | Composite health check (DB connectivity, migrations, env, service state); exits non-zero on failure. Dev-aware — `npm run pipetree status` vs the RPM's `/usr/bin/pipetree status`. The `occ status` idiom. |
| `brand:set` | `src/cli/commands/brand/index.ts` | Operator-side brand-text updates (`--app-name`, `--owner`, `--short-name`, with `--clear-*` variants) — headless equivalent of the admin Settings → Brand UI. `--logo-file <basename>` points at a file the operator drops under `$STORAGE_PATH/branding/`; `--clear-logo` removes it. |
| `backup:db [path]` | `src/cli/commands/backup/db.ts` | `pg_dump --format=custom` of `$DATABASE_URL` → `.db.dump` file. Positional path (absolute): a directory auto-names `pipetree-<ISO>.db.dump` inside it, a file path is used as-is — both one-off (no retention). Without it, falls back to `$BACKUP_PATH/pipetree-<ISO>.db.dump` with retention prune (keep last `$BACKUP_KEEP_LAST`, default 7). Works in dev or RPM. See [`docs/deployment.md`](deployment.md#backup--restore). |
| `backup:data [path]` | `src/cli/commands/backup/data.ts` | `tar -czf` of `$STORAGE_PATH` → `.data.tar.gz` file. Same path + retention semantics as `backup:db`, scoped to its own filename pattern. |
| `backup:sysconfig [path]` | `src/cli/commands/backup/sysconfig.ts` | RPM-only. Timestamped copy of `/etc/sysconfig/pipetree` → `.env` file at 0600 root:root. Same path + retention semantics as the other two, scoped to its own filename pattern. |
| `restore:db [path]` | `src/cli/commands/restore/db.ts` | `pg_restore --clean --if-exists` from a `.db.dump` file. Destructive — type-the-filename confirm (mandatory, no bypass). With no path, pick from the `$BACKUP_PATH` series (newest-first) or pass `--latest`; an explicit path resolves relative to `$BACKUP_PATH`, or is used as-is if absolute. Operator owns service stop/start coordination. |
| `restore:data [path]` | `src/cli/commands/restore/data.ts` | Wipe + extract `$STORAGE_PATH` from a `.data.tar.gz` file. Destructive — same typed-filename confirm; same no-path picker / `--latest`. Safe-path guard refuses to wipe system paths even if `$STORAGE_PATH` is misconfigured. |
| `restore:sysconfig [path]` | `src/cli/commands/restore/sysconfig.ts` | RPM-only. Write a previously-captured snapshot back to `/etc/sysconfig/pipetree` at `0640 root:pipetree`. Destructive — same typed-filename confirm; same no-path picker / `--latest`. Operator restarts the service afterward to apply. |

These are the only commands prod has access to. If a script needs to
run on prod, it goes here; otherwise it stays dev-only.

## Layout

```text
src/cli/
├── index.ts                          # entry point; wraps program in error formatter
├── program.ts                        # createProgram() — calls each namespace's register()
├── shared/
│   ├── prompts.ts                    # readline-based text/password/confirm/select + table()
│   ├── storage.ts                    # STORAGE_PATH validator
│   ├── audit.ts                      # auditCli() for destructive ops
│   ├── runtime-mode.ts               # dev-vs-RPM detection
│   ├── systemctl.ts                  # service start/stop/status helpers
│   ├── flock.ts                      # /run/pipetree mutex for backup/restore
│   ├── postgres-tools.ts             # pg_dump / pg_restore discovery
│   ├── backup-path.ts                # $BACKUP_PATH resolution
│   ├── backup-targets.ts             # backup filename patterns
│   ├── retention.ts                  # keep-last-N prune
│   └── tar.ts                        # tar wrapper for data backup/restore
└── commands/
    ├── setup/                        # setup
    ├── secret/                       # secret
    ├── status/                       # status
    ├── brand/                        # brand:set
    ├── users/                        # users:create, users:list, users:delete
    ├── images/                       # images:generate, images:process-metadata
    ├── backup/                       # backup:db, backup:data, backup:sysconfig
    ├── restore/                      # restore:db, restore:data, restore:sysconfig
    ├── notifications/                # notifications:dispatch        ← scheduled
    ├── uploads/                      # uploads:sweep                 ← scheduled
    ├── submissions/                  # submissions:lock-overdue      ← scheduled
    └── files/                        # files:sweep                   ← scheduled
```

`src/cli/index.ts` is the binary's entry point — it constructs the
`commander` program and calls each namespace's `registerXxx(program)`.
Each namespace's `index.ts` owns its own subcommand registrations, so
adding a new command is one line in the namespace index plus the
command file. Each command module exports `register(program)` that
attaches its definition.

## Build pipeline

A single `esbuild` bundle, driven by [`scripts/build-cli.ts`](../scripts/build-cli.ts)
(uses esbuild's JS API to avoid shell-escaping the banner). Output
lands at `bin/pipetree.js`, both locally (`npm run build:cli`) and
on the deploy host as part of `npm run build`.

Bundle settings:

- `format=esm`, `target=node24` — matches the prod runtime.
- **External**: `sharp`, `@prisma/*`, `prisma`, `@node-rs/argon2`,
  `libheif-js`. Resolved at runtime against the artifact's full
  `node_modules/` (the RPM ships the entire dep tree under
  `/usr/share/pipetree/node_modules/`). Pure-JS deps
  (`exifr`) bundle inline so the binary carries them; native / WASM /
  Prisma stays external.
- **Why bundle vs not**: the bundle has to survive
  `npm prune --omit=dev` so prod can run `node bin/pipetree.js`
  even after the prune step strips devDeps. Bundling pulls
  third-party JS deps into the binary so they're prune-safe;
  externals are runtime-resolved against `dependencies` (which
  `prune` leaves alone).
- **Shebang** lives in `src/cli/index.ts` (esbuild preserves it).
- **Banner**: a tiny `createRequire` shim so bundled CJS deps (most
  notably `dotenv`) can call `require()` from within the ESM
  bundle. Without it, the binary fails at load with `Dynamic require
  of "fs" is not supported`.
- `chmod +x` is applied by the build script after esbuild writes,
  so the binary stays directly invocable on the deploy host.
- A companion `bin/cli-manifest.json` is emitted alongside the
  bundle — `{ binary, subcommands }` introspected from the
  `commander` program. Currently used for operational tooling that
  wants a declarative subcommand list without invoking the binary.

`package.json#bin` declares the binary for npm-convention discovery:

```json
{
  "bin": { "pipetree": "./bin/pipetree.js" }
}
```

This isn't used by prod (we don't `npm install` the package), but
it's standard and lets dev workflows do `npm link` or
`npm install -g .` for local testing.

> **Dev caveat:** `bin/pipetree.js` only exists after a build, so a
> fresh checkout's `npm link` won't resolve until you run
> `npm run build:cli` once. For day-to-day dev, run subcommands via
> `npm run pipetree -- <subcommand>` (which uses `tsx`) — no bundle
> needed. `bin/` is gitignored.

## The binary

Prod usage:

```sh
pipetree users:create --role admin --email tyler@example.com --name "Tyler"
pipetree images:generate
pipetree images:process-metadata --resume
pipetree --help
pipetree users:create --help
```

`commander` provides `--help`, validates flags, dispatches subcommands,
and produces real error messages on typos (`error: unknown command 'foo'`
instead of `Cannot find module`).

## Env loading

The binary itself does **not** source any env file. It assumes every
var in [`src/lib/required-env.json`](../src/lib/required-env.json)
is already exported into the process. Splitting source-vs-prod
ownership: source ships a pure dispatcher; prod handles
environment loading.

The specific env-file path is prod's choice — the examples below
use `/opt/pipetree/.env` to match what the Fedora deploy
currently uses, but any readable path works. What matters is that
every var in `required-env.json` is exported into the process
before the binary runs.

**Interactive SSH** — prod ships a thin shim at `/usr/bin/pipetree`:

```sh
#!/bin/sh
# /usr/bin/pipetree — prod-owned shim, regenerated per-deploy
# to invoke the same Node major as the server (matching
# package.json#engines.node, currently 24.x). On Fedora that's
# /usr/bin/node-24; on other distros, whichever path the operator
# chose when installing the matching Node major. Invoking node
# explicitly (instead of relying on the binary's
# `#!/usr/bin/env node` shebang) keeps the CLI on the same Node
# major as the server — native modules (@node-rs/argon2,
# libheif-js) are compiled per-major, and a mismatch produces
# NODE_MODULE_VERSION failures on the first call into them.
set -a
. /opt/pipetree/.env
set +a
exec /usr/bin/node-24 /opt/pipetree/current/bin/pipetree.js "$@"
```

Sourcing then `exec`'ing — one file, one responsibility. The shim
follows deploys automatically because it `exec`s the `current/`
symlink target.

**Systemd-invoked ops** — direct invocation with `EnvironmentFile=`:

```ini
[Service]
EnvironmentFile=/opt/pipetree/.env
ExecStart=/usr/bin/node-24 /opt/pipetree/current/bin/pipetree.js images:process-metadata
WorkingDirectory=/opt/pipetree/current
```

Both patterns satisfy the env contract and the runtime-alignment rule.
Pick per use case; the shim is the default for human ops because it
covers the case the systemd pattern can't (interactive shell with no
env loaded).

## Subcommand conventions

- **Interactive when possible.** Prompt for missing required flags
  rather than failing — see existing pattern in `create-user.ts`.
  Per memory rule: first-class interactive CLI.
- **Idempotent.** Re-runs are safe. Batch operations track
  already-processed work and skip it (`--resume` semantics).
- **Exit codes.** `0` success, non-zero on any failure. Don't
  over-categorize until a real consumer needs differentiation —
  `commander` defaults are fine.
- **Logging to stderr.** Progress and status go to stderr so
  `journalctl` and direct invocations show output in real time.
  **stdout is currently unused** and reserved for future
  machine-readable output (JSON for piping into other tools); never
  emit human-readable progress there.
- **Long-running ops.** Emit progress at meaningful checkpoints
  (per-batch, per-N-items) so prod can see the script is alive.
- **Error formatting.** The entry point catches uncaught errors from
  action handlers and renders them as a single `error: <message>`
  line to stderr, exiting with code `1`. Stack traces are
  suppressed — for dev debugging, run subcommands directly with
  `tsx src/cli/index.ts <subcommand>` and let Node print the trace.
- **Destructive ops emit an audit line.** When a subcommand performs
  a destructive action (cascade delete, irreversible mutation), it
  emits a structured `[audit] cli action=… field=value … runner=user@host at=ISO`
  line to stderr immediately after the action succeeds. Solo-dev
  today, but `journalctl` retains the line and a future audit table
  can adopt the same shape. Use `auditCli()` from
  `src/cli/shared/audit.ts`. Currently emitted by: `users:delete`.

## Scheduled subcommands

A subset of subcommands run on a fixed cadence rather than on operator
demand. They share the conventions above plus the contract below. The
current set: `notifications:dispatch`, `uploads:sweep`, `submissions:lock-overdue`, `files:sweep`.

**No transport layer.** These used to live as `/api/cron/*` routes
authenticated via `CRON_SECRET` and triggered by a system cron entry
hitting `curl localhost:3000/api/cron`. The CLI replaces both: prod
runs the subcommand directly via systemd, the binary is the auth
boundary (filesystem perms + `EnvironmentFile=` ownership), no token
round-trip.

**Cadence is per-job, not per-namespace.** Each scheduled subcommand
declares its own cadence in the table above. The RPM ships the
`.service` + `.timer` pair for each — schedules are app-internal
(notification timing depends on the cutoff; auto-lock depends on
project cutoffs; the sweep is what keeps `$STORAGE_PATH` tidy), not
operator policy. Source owns the subcommand contract (idempotence,
cadence, runtime bound); the RPM owns the unit graph that exercises
it. The HTTP-era omnibus that bundled three jobs into one minute-tick
endpoint is gone; bundling unrelated jobs to amortize HTTP cost no
longer pays.

**Idempotence is required, not optional.** Re-entry can happen if a
run takes longer than its timer interval, if systemd retries after a
service failure, if a deploy restarts a unit mid-run, OR if an
operator invokes the command manually. Existing guards:
`notifications:dispatch` dedups via `SentNotification` (per type +
recipient + day), `uploads:sweep` operates on `expiresAt < now` rows
that disappear after `tearDownSession`, `submissions:lock-overdue`
filters by `locked: false` + age before mutating.

**Bound runtime to detect stuck runs.** Each shipped `.service` unit
sets `TimeoutStartSec=` with comfortable headroom over the timer
interval — 30s for `notifications:dispatch`, 2min for `uploads:sweep`,
10min for `submissions:lock-overdue`, and a generous window for the
daily `files:sweep`. systemd kills the run on
overrun; the next fire handles the deferred work because the job is
idempotent.

**Where the units live** — `/usr/lib/systemd/system/pipetree-{notifications-dispatch,uploads-sweep,submissions-lock-overdue}.{service,timer}`,
shipped by the RPM and auto-enabled in `%systemd_post`. Service unit
shape follows the generic pattern in [Env loading → Systemd-invoked
ops](#env-loading) above + the hardening posture used by
`pipetree.service` (`ProtectSystem=strict`, `ProtectProc=invisible`,
narrow `RestrictAddressFamilies`, syscall filter, capability bound).
The timer pairs the service to its `OnCalendar=` cadence with a
small `RandomizedDelaySec=` jitter to decouple from the :00 boundary.
See [`docs/deployment.md`](deployment.md) "What the RPM ships" for
the per-unit inventory.

Operator-policy timers (e.g. `pipetree backup:db` on a schedule) are
NOT shipped — destination, retention, and cadence are the operator's
call. See [`docs/deployment.md`](deployment.md) "Backup / restore"
for the operator-side pattern.

## Bootstrap (first admin)

Chicken-egg: the app has no users on first deploy. Flow:

1. Deploy the first release.
2. SSH into prod.
3. `pipetree users:create --role admin --email <you> --first-name <You> --last-name <You>`.
4. Prompts for a password interactively and sets it. Pass
   `--send-invite` instead if SMTP is configured and you want the
   invitee to set their own password via emailed link. Default is
   always the interactive prompt — no auto-magic based on SMTP
   configuration.
5. Log in via the web UI.

> **Implementation note:** `--send-invite` is wired as a flag but
> not yet functional — it currently warns and falls back to the
> interactive prompt. Tracked as follow-up work.

After bootstrap, all further user management can happen via the admin
UI; the CLI stays as the escape hatch (lost-admin recovery,
non-interactive provisioning).

## Adding a new subcommand

1. Write the subcommand module under `src/cli/commands/<namespace>/`.
   Follow the conventions above. Each module exports
   `register(program: Command): void` that calls
   `program.command(...)`.
2. Add it to the namespace's `index.ts` (one import + one call to
   `register(program)`). New namespace? Create
   `src/cli/commands/<namespace>/index.ts` exporting
   `registerXxx(program)` and call it from `src/cli/index.ts`.
3. Document the subcommand in the table above.

No build pipeline changes needed — esbuild picks up new subcommands
automatically via the import graph, and `bin/cli-manifest.json`
is regenerated from the `commander` program on every build.
