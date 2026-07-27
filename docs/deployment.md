# Deployment

This is the source-side deploy contract: what the repository provides
at a tagged commit, what the production host needs to run it, and the
invariants production can rely on. Operating the deployed service
(cutover, fleet management, observability beyond the health endpoint)
is out of scope here.

## Model

**RPM-as-artifact.** A tagged commit is built into a signed
`pipetree-<version>-1.fc<NN>.x86_64.rpm` from
`packaging/pipetree.spec`, published to a dnf repository, and
installed with `sudo dnf --refresh upgrade pipetree`.

This repository provides everything the build consumes — the spec,
the build scripts, and the tagged source. The build itself happens
outside this repo: run `rpmbuild -ba` yourself on a Fedora x86_64
host, or drive it from whatever build pipeline you operate. Build on
the same Fedora major you deploy to — the native bindings the RPM
ships (`@node-rs/argon2`, `sharp`, `libheif-js`) must match the
runtime glibc, and building on the target distro release eliminates
the cross-compile surface and glibc-version drift.

## RPM dependencies

Declared by `packaging/pipetree.spec`'s `Requires:`:

| Package | Why |
|---|---|
| `nodejs24` | Runtime. The service unit's `ExecStart` hardcodes `/usr/bin/node-24` — the parallel-install package's versioned binary, not the unversioned `node` (which is v22 on F43). |
| `systemd` (transitively, via `Requires(post)`/`(preun)`/`(postun)`) | Service unit + `%systemd_post`/`_preun`/`_postun` macros. |

**Deliberately NOT declared as `Requires:`:**

| Package | Why omitted |
|---|---|
| `httpd`, `mod_ssl` | Operator's reverse-proxy and TLS choice. The RPM ships an Apache snippet at `/usr/share/pipetree/apache-snippet.conf` for operators that pick Apache; operators picking nginx, Caddy, or anything else ignore it. The package doesn't dictate the proxy. |
| `postgresql-server` | Postgres may run on the same host or remote. `Requires:`-ing the server package would install it locally even when it's not wanted. The migrate unit orders `After=postgresql.service`/`Wants=postgresql.service` — if postgres runs locally that ordering kicks in; if remote it's a no-op. |
| `shadow-utils` | `%pre` uses `%sysusers_create_package`, not `useradd`. systemd-sysusers handles user creation declaratively and is already in the base system. |
| `policycoreutils-python-utils` | No SELinux `fcontext` rules to apply. Default labels on RPM-owned paths (`usr_t`, `var_lib_t`, `var_cache_t`) are sufficient — Apache reverse-proxies to the bound port over TCP, no off-tree file reads. |

## Infrastructure prerequisite

The host must already be subscribed to the dnf repo the RPM is
published to, with that repo's signing key trusted. With a typical
self-hosted repo:

```bash
sudo rpm --import https://repo.example.com/RPM-GPG-KEY-example
sudo curl -fsSLo /etc/yum.repos.d/example.repo \
    https://repo.example.com/example.repo
```

Serve both the `.repo` file and the pubkey as static files from
the repo itself (not packaged) to avoid the bootstrap chicken-and-egg
of installing a package to discover where to install packages from.
The repo is not declared as a `Requires:` for the same reason — by
the time dnf can fetch this package, the host has already loaded the
repo definition.

## Per-host runtime environment

**Two-layer env file scheme.** The RPM ships a read-only canonical
defaults file. The operator provides an override file (NOT shipped
by the RPM) for host-specific values and secrets. The systemd unit
loads both with standard "later wins" semantics; the operator's file
is optional via the `-` prefix on its `EnvironmentFile=` line.

| Layer | Path | Owner | Notes |
|---|---|---|---|
| Defaults | `/usr/lib/pipetree/default.env` | RPM (read-only) | Documents every env var the runtime understands and supplies sane defaults for the ones that have them (`HOSTNAME`, `PORT`, `STORAGE_PATH`). Required-but-secret vars are listed with empty values so the file doubles as the authoritative env catalog. |
| Override | `/etc/sysconfig/pipetree` | Operator (NOT shipped) | Host-specific values and secrets: `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `AUTH_PASSWORD_PEPPER`, SMTP creds, etc. Optional — the unit loads it via `EnvironmentFile=-` so the service starts cleanly on a host where the operator hasn't created it (though startup will then fail runtime-config validation, which is the intent). |

Why two layers instead of one `%config(noreplace)` template: upgrades
that add a new env var grow the canonical defaults file (RPM-owned,
upgraded cleanly), while the operator's override file is never touched
by dnf. No `.rpmnew` merge step; no risk of dnf dropping a stale
operator-edited template back into place.

### Runtime required

The single canonical list lives at
[`src/lib/required-env.json`](../src/lib/required-env.json). One
flat list — required in every mode (dev source-tree, RPM-installed
deploy, both):

```json
[
  "DATABASE_URL", "STORAGE_PATH",
  "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "AUTH_PASSWORD_PEPPER",
  "GOOGLE_MAPS_API_KEY", "GOOGLE_MAPS_API_KEY_CLIENT",
  "SMTP_HOST", "SMTP_FROM"
]
```

[`src/lib/runtime-config.ts`](../src/lib/runtime-config.ts) refuses
to start the app if any required var is missing or fails format
validation. [`tests/unit/required-env.test.ts`](../tests/unit/required-env.test.ts)
asserts the file shape on every CI run and every pre-commit `npm test`.

| Variable | Notes |
|---|---|
| `DATABASE_URL` | `postgresql://` connection string. Operator-supplied. Both the migrate unit and the main service read it. |
| `STORAGE_PATH` | Absolute path on a writable volume. Default in `default.env`: `/var/lib/pipetree/storage`. The `pipetree` user must own it; `StateDirectory=` in the unit creates `/var/lib/pipetree/` at 0750. The `storage/` subdir is created by the app on first use. |
| `BETTER_AUTH_SECRET` | ≥ 32 chars. Operator-supplied. Generate with `pipetree secret`. Rotation invalidates all existing sessions. |
| `BETTER_AUTH_URL` | Public origin (e.g. `https://pipetree.example.com`). Operator-supplied. Both server-side absolute-URL generation and CSRF origin checks rely on it. |
| `AUTH_PASSWORD_PEPPER` | ≥ 32 chars. Operator-supplied. Generate with `pipetree secret`. Rotation invalidates all existing passwords — change with intent. |
| `GOOGLE_MAPS_API_KEY` | Server-side Google Places key (used by `/api/places/*`). Distinct from the client key — Google's referrer-locked client keys can't be used for server-side calls. The new-submission location-picker flow depends on it. |
| `GOOGLE_MAPS_API_KEY_CLIENT` | Client-side Google Maps JS key, referrer-locked to the deployed origin. Read server-only by the dashboard layout and injected per-request into the RSC stream via a context provider — never baked into the shipped RPM, so each operator's deploy uses their own key. Intentionally NOT named `NEXT_PUBLIC_*` to keep `next build` from inlining it. The project map view, submission-map modal, and location-picker can't render without it. |
| `SMTP_HOST` | SMTP server hostname, OR the literal value `stdout` (officially supported dev transport — see "Email transport in dev" below). Email is feature-required (invites, password resets, lock-overdue + scheduled notifications), so this is required in every mode. |
| `SMTP_FROM` | From-address for outgoing email. Required in every mode so template construction is uniform — even the stdout transport renders the From header. Other SMTP vars (`SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_NAME`, `SMTP_REPLY_TO`, `SMTP_TLS_REJECT_UNAUTHORIZED`) are optional and have sane defaults — see `packaging/default.env`. |

#### Email transport in dev

Two officially supported dev-side options for SMTP:

1. **Mailpit (recommended)** — run [Mailpit](https://mailpit.axllent.org) as a podman quadlet on the dev host. It listens on `127.0.0.1:1025` for SMTP and exposes a web UI at `http://localhost:8025` for captured messages. Dev's `.env`: `SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`, `SMTP_FROM=dev@local`. Same SMTP code path as prod, full HTML/text/header fidelity.

2. **Stdout transport (low-friction)** — `SMTP_HOST=stdout`. The mailer skips the network entirely and writes the full RFC 822 message to stderr. Use when even Mailpit is more setup than the task warrants; lose HTML preview fidelity in exchange. `SMTP_FROM` is still required because template construction goes through the same render path.

`HOSTNAME` and `PORT` aren't in `required-env.json` because they have
safe defaults supplied by the canonical defaults file: `HOSTNAME=127.0.0.1`
(loopback-only, reverse proxy fronts) and `PORT=3000`. Override either
in the operator's `/etc/sysconfig/pipetree` if you need a
different bind.

### Runtime optional

Optional vars in the runtime contract. SMTP gets rows here because
its *ancillary* knobs are optional even though the transport itself
(`SMTP_HOST` + `SMTP_FROM`) is required:

| Variable | Default + effect when absent |
|---|---|
| `SMTP_PORT` | Defaults to nodemailer's standard SMTP submission port. |
| `SMTP_USER`, `SMTP_PASS` | Both empty → no-auth SMTP (the localhost-Postfix-relay topology). Set both to authenticate (direct-vendor model). |
| `SMTP_FROM_NAME` | Defaults to the current brand's `appName` from the typed Settings row, so undecorated installs send `"Pipetree" <addr>` instead of a bare address. Per-send brand read so admin brand edits propagate without a restart. |
| `SMTP_REPLY_TO` | Empty → no `Reply-To` header. |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | Defaults to `true`. Set to `false` for the loopback Postfix relay topology where the relay presents a self-signed cert. |

`SENTRY_RELEASE` is **not operator-tunable**. The value is inlined
into bundles at build time — by Next.js's `env:` block for the
Next bundles (client + server + SW), and by esbuild's `define`
in the CLI / seed / standalone-server build scripts. Always
`pipetree@${version}` matching the uploaded sourcemap. No
`SENTRY_ENVIRONMENT` knob — single-tenant pipetree has one
deploy + one Sentry project; tagging an environment would be
redundant noise that adds no filtering value.

### Build + runtime

The codebase has no runtime-read `NEXT_PUBLIC_*` env vars. Two
distinct mechanisms cover what those would have done:

- **Build-time identifiers** (Sentry DSN, project / org slugs) are
  read from env during the build and inlined into the bundles —
  `src/lib/sentry-config.ts` documents the inline mechanisms.
  Per Sentry's own security model these are project identifiers,
  not cryptographic secrets (the DSN appears in the client bundle
  either way after `next build`), so a build environment supplies
  them as plain variables rather than secrets; keeping them out of
  source keeps the repo tenant-agnostic. Unset → empty → every
  `Sentry.init` no-ops and upload is skipped, so local builds and
  public forks don't phone home.
- **Per-deploy operator values** (Maps client key) flow via the
  server-component + context-provider pattern documented in
  "Client-side per-deploy config" below — read server-only at
  request time, injected into the RSC stream, never inlined into
  static JS.

#### Client-side per-deploy config

Values that need to reach the browser but ALSO need to be per-deploy
(operator's own Google Maps key, eventually any other branded
client config) flow as:

1. `src/lib/client-config.ts` reads the env once at module load —
   `import "server-only"` keeps the module out of client bundles.
2. `src/app/(dashboard)/layout.tsx` (Server Component) wraps its
   render tree in `<MapsApiKeyProvider value={CLIENT_MAPS_API_KEY}>`.
3. The RSC payload that ships to the browser carries the value as
   provider props — per-request, per-deploy.
4. Client components (`CompletionMap`, `SubmissionMap`,
   `LocationPicker`) consume via `useMapsApiKey()`.

Result: the RPM artifact contains no API keys. Each operator's
deploy reads their own value from `/etc/sysconfig/pipetree` and
serves it from their own running process. Security model is
Google's standard referrer-restriction on the client key.

`scripts/check-env-templates.ts` keeps `packaging/default.env` in
sync with the canonical required-env list — runs in CI and fails
the build on drift.

### Build-time only (optional)

Sentry source-map upload runs as part of `next build` via
`@sentry/nextjs`'s plugin. The DSN + org / project slugs arrive as
build-time env (plain variables — non-sensitive identifiers, see
"Build + runtime" above); only the auth token is a real secret:

```text
SENTRY_DSN, SENTRY_ORG, SENTRY_PROJECT   (build-env variables)
SENTRY_AUTH_TOKEN                        (secret)
```

When present, source maps upload during the rpmbuild and
production stack traces resolve to readable TypeScript. When
absent, upload is skipped and the build succeeds anyway (stack
traces in Sentry stay minified). The auth token is a write-scoped
credential — Sentry-documented secret — used only during build, in
the rpmbuild env, never shipped.

## What the RPM ships

| Path | Mode | Purpose |
|---|---|---|
| `/usr/share/pipetree/server.js` | 0644 | Custom Next.js entrypoint (compiled from `server.ts` by `scripts/build-server.ts`). Owns graceful SIGTERM drain for in-flight HTTP requests and the long-lived SSE realtime stream. |
| `/usr/share/pipetree/.next/` | 0755 | Next build output. |
| `/usr/share/pipetree/.next/cache` | symlink | → `/var/cache/pipetree/`. Next's runtime cache (ISR, image opt, fetch) writes redirected into a writable, systemd-managed dir. |
| `/usr/share/pipetree/node_modules/` | 0755 | Full prod dep tree incl. native bindings (`@node-rs/argon2`, `sharp`, `libheif-js`, Prisma engines). |
| `/usr/share/pipetree/public/` | 0755 | Static assets. |
| `/usr/share/pipetree/package.json` | 0644 | Read by Node at startup. |
| `/usr/share/pipetree/prisma/` | 0755 | Schema + migration SQL files (read by the migrate unit). |
| `/usr/share/pipetree/prisma.config.ts` | 0644 | Prisma CLI config (datasource URL, schema path). |
| `/usr/share/pipetree/bin/seed.js` | 0755 | Pre-compiled seed runner. Idempotent upsert of all lookup data. |
| `/usr/share/pipetree/bin/pipetree.js` | 0755 | Operational CLI core (see [cli.md](cli.md)). Invoked through the `/usr/bin/pipetree` wrapper, not directly. |
| `/usr/bin/pipetree` | 0755 | CLI wrapper script. Sources the two-layer env (`default.env` + optional `/etc/sysconfig/pipetree`), then `exec`s `/usr/bin/node-24 /usr/share/pipetree/bin/pipetree.js "$@"`. Operators run `sudo pipetree <subcommand>` without needing to know the env-file paths. |
| `/usr/share/pipetree/apache-snippet.conf` | 0644 | Reverse-proxy snippet. NOT in `/etc/httpd/conf.d/` — the operator `Include`s it from their own vhost. Snippet ships the host-portable bits: security headers, static-asset cache headers, the base `ProxyPass` plumbing, `ProxyTimeout 3600` so Apache's default 60s idle-cut doesn't sever the long-lived SSE realtime stream, and ModSecurity engine-off exclusions (guarded by `<IfModule mod_security2.c>`, no-op elsewhere) for the two endpoints a generic WAF misreads: chunked-upload PUTs (opaque binary bodies — CRS content-type policy + the stock 128 KB no-files body limit block every chunk) and the `/monitoring` Sentry tunnel (text/plain envelopes — same rule silences all client-side telemetry). Top-of-file comment lists the Apache modules the snippet assumes loaded: `mod_headers mod_proxy mod_proxy_http`. |
| `/usr/lib/pipetree/default.env` | 0644 | Canonical defaults env file, RPM-owned, read-only. See "Per-host runtime environment" above. |
| `/usr/lib/systemd/system/pipetree.service` | 0644 | Main service unit. |
| `/usr/lib/systemd/system/pipetree-migrate.service` | 0644 | Migration oneshot. Not enabled, no `[Install]` — invoked by `pipetree-upgrade.service`. |
| `/usr/lib/systemd/system/pipetree-seed.service` | 0644 | Lookup-data seed oneshot, ordered `After=pipetree-migrate.service`. Same lifecycle as migrate — invoked by `pipetree-upgrade.service`, not enabled. |
| `/usr/lib/systemd/system/pipetree-upgrade.path` | 0644 | Opt-in Path unit watching `/usr/share/pipetree/package.json` for changes. When enabled, triggers `pipetree-upgrade.service` on every `dnf upgrade`. Not enabled by default — operator opts in once with `sudo systemctl enable --now pipetree-upgrade.path`. |
| `/usr/lib/systemd/system/pipetree-upgrade.service` | 0644 | Oneshot orchestration — three `ExecStart=` lines chain `pipetree-migrate.service` → `pipetree-seed.service` → `try-restart pipetree.service`. Invoked by the Path unit OR directly by an operator (`sudo systemctl start pipetree-upgrade.service`). Not enabled at boot. `ExecStartPre=` does a `systemctl daemon-reload` so the auto-orchestration path sees fresh unit-file definitions before the chain runs. Pre-upgrade DB snapshot is independent — captured by the RPM's `%pre` scriptlet before file replacement (see "Backup / restore" below). |
| `/usr/lib/systemd/system/pipetree-notifications-dispatch.{service,timer}` | 0644 | App-internal timer: send any pending warning-reminder + late-notification emails. Minute cadence; small `RandomizedDelaySec` decouples from the :00 timer pile-on. Auto-enabled by `%systemd_post`. Schedule is load-bearing (notification timing against the project cutoff), not operator policy. |
| `/usr/lib/systemd/system/pipetree-submissions-lock-overdue.{service,timer}` | 0644 | App-internal timer: lock submissions sitting unlocked past the 12h cutoff. Hourly cadence with `RandomizedDelaySec=60s`. Auto-enabled by `%systemd_post`. Schedule is load-bearing. |
| `/usr/lib/systemd/system/pipetree-uploads-sweep.{service,timer}` | 0644 | App-internal timer: GCs abandoned `UploadSession` rows past `expiresAt` (chunked uploads dropped mid-flight). Five-minute cadence with `RandomizedDelaySec=10s`. Auto-enabled by `%systemd_post`. Schedule is load-bearing. |
| `/usr/lib/systemd/system/pipetree-files-sweep.{service,timer}` | 0644 | App-internal timer: reap stale soft-deleted drafts (`DraftEntry.removedAt` past retention) and unlink orphaned file blobs under `$STORAGE_PATH`. Daily at 02:30. Auto-enabled by `%systemd_post`. Schedule is load-bearing (storage tree depends on the sweep running). |
| `/usr/lib/sysusers.d/pipetree.conf` | 0644 | Declarative system-user creation (processed by `systemd-sysusers` via `%sysusers_create_package` in `%pre`). Replaces the `%pre` + `useradd` shape. |
| `/usr/lib/tmpfiles.d/pipetree.conf` | 0644 | Pre-creates the state/cache/storage dirs at 0750 `pipetree:pipetree` (including `/var/lib/pipetree/storage/branding/` — the admin-uploadable target for logo files referenced by `pipetree brand:set --logo-file`, needs to exist independent of whether pipetree.service has ever started), `/var/backups/pipetree/` at 0700 `pipetree:pipetree` (matches the `BACKUP_PATH` default the RPM's `default.env` ships; operators who override `$BACKUP_PATH` in `/etc/sysconfig/pipetree` mkdir their own location and the pre-created dir here goes unused), and the `/run/pipetree/` runtime dir at 0700 `pipetree:pipetree` for mutual exclusion across `backup:*` and `restore:*` commands. |
| `/usr/lib/systemd/system-preset/50-pipetree.preset` | 0644 | Preset policy enabling the four app-internal timers (notifications-dispatch, uploads-sweep, submissions-lock-overdue, files-sweep) on first install. Without this file, `%systemd_post` falls through to the Fedora default (`disable *`) and the "auto-enabled" claim above is false. `pipetree.service` is intentionally NOT in the preset — its activation is gated on `pipetree setup` having populated `/etc/sysconfig/pipetree`. |

Created at runtime by the unit (not in the RPM):
`/var/lib/pipetree/` (`StateDirectory=`),
`/var/cache/pipetree/` (`CacheDirectory=`). The
`.next/cache` symlink resolves through here.

## What the RPM does NOT ship (operator-owned)

| Path | Operator responsibility |
|---|---|
| `/etc/httpd/conf.d/pipetree.conf` (or any other proxy vhost) | The Apache vhost itself: `ServerName`, TLS cert paths, log paths, `<VirtualHost>` blocks, HTTP→HTTPS redirect. `Include /usr/share/pipetree/apache-snippet.conf` from inside the `<VirtualHost *:443>` block — the snippet ships the ProxyPass + security headers + static-asset cache headers + SSE-safe `ProxyTimeout`. Operator only needs to handle the host-specific bits. |
| `/etc/sysconfig/pipetree` | The env-override file. Required-env values (DATABASE_URL, BETTER_AUTH_*, AUTH_PASSWORD_PEPPER) live here — the service runtime-config-validates on startup and refuses to run if they're missing. **Canonical permissions: `0640 root:pipetree`** — the service-secrets pattern (mirrors `/etc/shadow` + `root:shadow`, `/etc/ssl/private/*.key` + `root:ssl-cert`). Both `pipetree setup` and `pipetree restore:sysconfig` write at this mode and chown to the service group; systemd loads EnvironmentFile= entries as root before dropping to User=pipetree; systemd-timer-driven CLI invocations run as the pipetree user and read via group membership; operator-invoked `sudo pipetree <cmd>` works regardless. The wrapper detects the permission case up front and emits a `run with sudo` directive error rather than letting bash's `Permission denied` surface mid-source. |
| `/etc/systemd/system/pipetree.service.d/notify.conf` (or similar) | Optional drop-in if the operator wants `OnFailure=` notification routed somewhere — the RPM no longer bakes in `OnFailure=systemd-failure-notify@%n.service` because that's a notification-policy choice and an implicit coupling to whatever ships the target unit. |
| The PostgreSQL database itself | Connection string in `DATABASE_URL`; could be local or remote. The migrate unit orders `After=postgresql.service`/`Wants=postgresql.service` for the local case but doesn't require it. |

### Operator ergonomics not yet shipped

Two canonical-Fedora additions are known-deferred — useful but not load-bearing for the v1 cut:

- **Bash completion** at `/usr/share/bash-completion/completions/pipetree`. Commander has a completion generator; if/when the CLI wires it, the spec adds the file to `%files`. Until then, operators tab-complete subcommands by typing them out.
- **Man page** at `/usr/share/man/man1/pipetree.1.gz`. Generated via `help2man` at build time from `pipetree --help`. Defer until the CLI surface is stable enough to be worth documenting twice (the page tends to lag the `--help` text if both are maintained too early).

## Build

`packaging/pipetree.spec` drives the build. The builder invokes
`rpmbuild -ba` on a Fedora x86_64 host (see "Model") — the spec's
`%build` runs `npm ci && npm run build` (which exercises the
prebuild chain: `docs:api`, `build:seed`, `build:cli`,
`build:server`, then `next build`, then the postbuild real-boot
smoke).

**Do NOT export `NODE_ENV=production` before `npm ci` in `%build`.**
npm treats `NODE_ENV=production` as implicit `--omit=dev`, which
strips husky/tsx/eslint/typescript/etc. — but the package's `prepare`
script unconditionally invokes `husky`, so the install dies with
`husky: command not found` before the build ever starts. Next.js
sets `NODE_ENV=production` itself for `next build`; the spec doesn't
need to pre-set it. The canonical husky-in-CI bypass is `HUSKY=0`,
which the husky binary detects and turns into a no-op.

**The postbuild smoke** spawns `node server.js` on a random loopback
port with a hermetic stub environment, waits up to 30 seconds for
the port to bind, sends SIGTERM, and asserts a clean exit-0 within a
further 10-second budget. The build fails if the bundle doesn't bind
within the bind window, exits non-zero, or doesn't exit within the
shutdown window.

**Hermetic stub environment.** Every required-env value is forced
regardless of what's inherited. The smoke behaves the same in CI,
locally, and during any local rpmbuild — no "stub when absent, real
when present" branching. Values are syntactically valid (they pass
`runtime-config.ts` format and length validation) but never reach a
real resource:

- `DATABASE_URL` → `postgresql://smoke:smoke@db.smoke.invalid:5432/smoke`. The `.invalid` TLD is RFC 6761-reserved as guaranteed-unresolvable. Any boot-path DB touch fails `ENOTFOUND` at build time instead of silently dialing whatever DB happens to be in inherited env.
- `SENTRY_DSN` is not runtime env — the DSN is inlined at build
  time (see "Build-time only" above), so the smoke runs whatever
  the build baked in. Builds without it inline empty → Sentry init
  no-ops; a build that supplies a real DSN has init fire and may
  emit one session-start event (accepted noise, documented in
  `scripts/postbuild.ts`).
- `NODE_ENV` → `production`. The smoke exercises the prod code path.
- Other required keys → placeholder strings of valid length.

**What the build smoke catches:** module resolution failures, ESM/CJS
interop errors, `runtime-config.ts` validation gaps, startup
import-graph errors, `listen()` succeeding, and the shutdown handler
running cleanly to exit 0.

**What the build smoke does NOT catch:** real DB connectivity,
migration state, real Sentry transport, real SMTP, real filesystem
state, or real env shape. Those are production-side concerns
exercised on the actual host after `dnf upgrade`.

## Signing

Sign the RPM so hosts can verify what they install (`rpm -K` on the
artifact, `gpgcheck=1` in the repo definition). Key management is
the builder's concern; a shape that has worked well:

- **Keep the signing key out of the build pipeline's secrets.** Bind
  it to the build host's root keyring (`/root/.rpmmacros` →
  `%_gpg_name`) and expose signing to the build user through a
  narrow sudo rule on `/usr/bin/rpmsign --addsign <allowed-path>`.
  Compromise scope of the build user is then "can sign an RPM at the
  allowed path," not "can take the key elsewhere."
- **Sign with a subkey**, cross-signed by a master key kept offline,
  and serve the combined public key as a static file next to the
  repo (see "Infrastructure prerequisite"). Revoking the subkey
  doesn't invalidate the master or any sibling subkeys.

## Database

Migrations and seed data are applied by `pipetree-upgrade.service` —
never on boot, never on a plain `systemctl restart`, never as a side
effect of `dnf install` / `dnf upgrade`. The release files land first;
the operator (or the opt-in Path unit) drives the orchestration step
separately. Matches the canonical Fedora pattern (`dnf upgrade
postgresql-server` lands files; `postgresql-setup --upgrade` is a
separate operator step).

The mechanism is two systemd oneshot units that exist to be invoked
explicitly by `pipetree-upgrade.service`:

- `pipetree-migrate.service` — runs `prisma migrate deploy` against the configured `DATABASE_URL`.
- `pipetree-seed.service` — runs `node bin/seed.js` (idempotent upsert of all lookup data).

Pre-upgrade DB safety snapshot is NOT in this orchestration — it's
captured by the RPM's `%pre` scriptlet before the new files replace
the old ones on disk. See "Backup / restore" → "Pre-upgrade DB
snapshot (automatic)" for the timing rationale.

None ship an `[Install]` section. None is enabled. The main service
does NOT pull them in via `Requires=`. They sit dormant until
`pipetree-upgrade.service` (manual via `sudo systemctl start` or
auto-orchestrated via the Path unit) invokes them — boot doesn't
trigger them, plain `systemctl restart` doesn't trigger them, and
`dnf upgrade` doesn't trigger them from the spec scriptlet either.

### Why operator-driven instead of auto-applied in %posttrans

Two earlier designs ran the migrate/seed/restart chain automatically:

1. **`Requires=` + `RemainAfterExit=yes` on migrate.service.** After
   first boot, migrate is `active (exited)` and stays that way; the
   `%systemd_postun_with_restart` macro then restarts main on upgrade
   but DOESN'T re-trigger migrate (systemd sees it as still active).
   Main restarts on new code against OLD schema. Silent breakage.
2. **`%posttrans` runs migrate + seed + try-restart on every dnf
   transaction.** Fixes the silent-breakage bug from (1), but conflates
   "files installed" with "data initialized" in a way the canonical
   Fedora pattern deliberately separates. First install hits a
   chicken-egg with `/etc/sysconfig` (need it before %posttrans, can't
   get the template until install lands). Operators in maintenance
   windows can't stage the file change separately from the schema
   change. Tyler-shaped UX optimization at the cost of canonicalness
   and operator agency.

Current design: the RPM's `%pre` scriptlet captures a DB safety
snapshot (using the outgoing CLI, before file replacement). Then
`dnf install` / `dnf upgrade` lands files + runs `systemctl
daemon-reload` so new unit files are visible. The orchestration step
(`pipetree-upgrade.service` chaining migrate + seed + try-restart)
is a discrete operator action — manual by default (`sudo systemctl
start pipetree-upgrade.service`), opt-in for auto-orchestration via
the `pipetree-upgrade.path` systemd Path unit. Mirrors
postgresql-setup / mariadb-secure-installation discipline while
preserving the one-command opt-in for operators who want it.

### Migrate unit

```ini
[Unit]
Description=Prisma migrations for pipetree
After=network-online.target postgresql.service
Wants=network-online.target postgresql.service

[Service]
Type=oneshot
User=pipetree
Group=pipetree
WorkingDirectory=/usr/share/pipetree
EnvironmentFile=/usr/lib/pipetree/default.env
EnvironmentFile=-/etc/sysconfig/pipetree
Environment=NODE_ENV=production
Environment=HOME=/var/lib/pipetree
ExecStart=/usr/bin/node-24 node_modules/.bin/prisma migrate deploy
TimeoutStartSec=infinity
```

`TimeoutStartSec=infinity` because a real production migration on a
large dataset can legitimately exceed systemd's default 90s start
timeout. The dnf upgrade transaction blocks until the migration
completes; an operator killing the transaction mid-migration is a
worse outcome than waiting.

### Seed unit

Same shape, ordered `After=pipetree-migrate.service` so when
both get invoked back-to-back from `%posttrans`, seed runs against a
migrated schema.

```ini
[Unit]
Description=Lookup data seed for pipetree
After=network-online.target postgresql.service pipetree-migrate.service
Wants=network-online.target postgresql.service

[Service]
Type=oneshot
User=pipetree
Group=pipetree
WorkingDirectory=/usr/share/pipetree
EnvironmentFile=/usr/lib/pipetree/default.env
EnvironmentFile=-/etc/sysconfig/pipetree
Environment=NODE_ENV=production
Environment=HOME=/var/lib/pipetree
ExecStart=/usr/bin/node-24 bin/seed.js
TimeoutStartSec=infinity
```

### Spec %posttrans

```bash
%posttrans
if [ -d /run/systemd/system ]; then
    systemctl daemon-reload
    if [ "$1" -eq 1 ]; then
        # First install — point operator at `pipetree setup`.
        cat <<'MSG' …
    elif systemctl is-enabled --quiet pipetree-upgrade.path; then
        # Operator has opted into auto-orchestration. The Path unit
        # will fire on package.json change and run
        # pipetree-upgrade.service.
        echo "Upgrade detected. ..."
    else
        # Upgrade, no opt-in — point operator at the upgrade unit.
        cat <<'MSG' …
    fi
fi
```

The scriptlet does no schema/data work and doesn't restart the
service. Its only side effects are `daemon-reload` (so the newly-
installed unit files are visible to systemd) plus an informational
message routed on three conditions: first install, upgrade with
auto-orchestration enabled, and upgrade without it. The orchestration
itself happens in `pipetree-upgrade.service` — driven by the operator
(`sudo systemctl start pipetree-upgrade.service`) or by the Path
unit when enabled.

`%systemd_postun_with_restart` is NOT used in this spec. The
non-restart `%systemd_postun` variant is used instead, so dnf
transactions never restart the running service via rpm macros.
Restart is driven by `pipetree-upgrade.service` either way — manual
or via the Path unit.

## Migration backward-compatibility

Migrations must be **forward-compatible** with the previously
deployed code. `pipetree-upgrade.service` runs migrate → seed →
try-restart in that order, which means the OLD code (still running
against the DB) sees the NEW schema briefly between migrate
completion and the main-service restart. The window also extends
arbitrarily when the operator delays running
`sudo systemctl start pipetree-upgrade.service` after `dnf upgrade`
lands new files — the OLD code continues running and any client
request hits the OLD app against whatever the current DB state is.

This invariant is enforced in CI by [Squawk](https://github.com/sbdchd/squawk).
A migration that drops a column, drops a NOT NULL constraint, renames
a column or table, changes a column type, or adds a required field
without a default fails the gate. The cost of the rule: every breaking
schema change is split across releases (see "Expand-and-contract"
below). The benefit: a downgrade is never a coin flip — the previously
deployed code is provably compatible with the schema that resulted
from the migration it was reverted from.

### Expand-and-contract

When a schema change genuinely requires removing or reshaping the old
form, it splits across at least three releases:

- **Release N (expand):** Additive only. Add the new column / type /
  index. Keep the old shape in place. Application code dual-writes
  if both shapes need to stay in sync during the transition.
- **Release N+1 (use):** Application code switches reads to the new
  shape. The old shape still exists in the DB but is no longer
  referenced by either old or new code paths.
- **Release N+2 (contract):** Drop the old shape. Only safe once
  Release N+1 is no longer the rollback target — i.e., no operator
  could legitimately revert past N+1 and find code that references
  the dropped column.

The contract-phase migration bypasses its rule via a `.squawk.toml`
`excluded_paths` entry. Each entry pairs the migration path with the
rule it bypasses and the justification — the entry IS the audit trail.

```toml
# .squawk.toml
excluded_paths = [
  # 20260521210000_drop_attachment_category_id: bypasses ban-drop-column.
  # Contract phase of categoryId → category enum migration started in
  # 20260521090000_attachment_category_to_enum. The categoryId column
  # has been unreferenced since release 2.93.0; safe to drop in 2.95.0.
  "**/20260521210000_drop_attachment_category_id/migration.sql",
]
```

> **Squawk version caveat (2.53.0).** Squawk also documents an inline
> `-- squawk-ignore <rule>` comment ([squawkhq.com/docs/cli §
> "Disabling rules via comments"][squawk-ignore]). In 2.53.0 that
> comment prints the warning but does NOT suppress squawk's non-zero
> exit — verified via direct exit-code capture.
> Path-based exclusion is the working mechanism today. If a future squawk
> release fixes the inline-comment exit behavior, the convention can
> flip back — the justification text moves from `.squawk.toml` back
> to a comment above the statement, the `excluded_paths` entry comes
> out.
>
> `lint-staged`'s squawk command carries `--no-error-on-unmatched-pattern`
> so a pre-commit hook where the only staged migration is
> path-excluded doesn't error on "no files to check after exclusion."
>
> [squawk-ignore]: https://squawkhq.com/docs/cli#disabling-rules-via-comments

### Rollback

`dnf downgrade pipetree-<previous>` installs the previous RPM but
does **not** roll migrations back. Forward-only migrations are the
only viable rollback path; the expand-and-contract discipline above
is what makes the downgraded RPM safe to run against the newer
schema.

## Health endpoint

`GET /api/health` returns `200 {"status":"ok"}` when the DB is
reachable, `503` when not. Served by
[`src/app/api/health/route.ts`](../src/app/api/health/route.ts).

The path is hardcoded in this contract. Any change to it gets
reflected here.

## Shutdown contract

`server.js` handles `SIGTERM` and `SIGINT` gracefully. systemd's
default `KillSignal=SIGTERM` and `TimeoutStopSec=90s` are both
correct for this contract.

On signal, the app:

1. Stops accepting new connections via `server.close()`. Idle keep-alive connections are closed immediately (`server.closeIdleConnections()`).
2. Drains in-flight HTTP requests with a **30-second hard cap**. At the cap, `server.closeAllConnections()` force-cuts anything still running — including open SSE realtime streams, which are long-lived HTTP requests and never resolve on their own. Clients see the stream end and `EventSource` auto-reconnects against the new server.
3. `await prisma.$disconnect()`.
4. `await Sentry.close(2000)`.
5. `process.exit(0)`.

A clean exit-0 keeps systemd from marking the unit as failed, so any
operator-attached `OnFailure=` hook (drop-in at
`/etc/systemd/system/pipetree.service.d/notify.conf`) stays
silent on a clean stop and fires only on real failures — unhandled
crashes, OOM, runtime-config validation errors, shutdown-handler bugs
that hit `TimeoutStopSec` and get SIGKILLed (exit 137). The RPM does
NOT ship the `OnFailure=` hook itself; notification policy is an
operator choice (and would imply implicit coupling to whatever ships
the target unit).

**In-flight ceiling.** The 30-second drain cap is the upper bound on
how long a single in-flight request can hold up shutdown. Currently
30s to absorb image-upload submissions (multi-photo daily logs
through sharp + libheif). Tunable in `server.ts`.

## Service unit notes

The full main service unit lives in `packaging/pipetree.service`
and carries a strict hardening posture
(`ProtectSystem=strict`, `ProtectKernelTunables`, `RestrictNamespaces`,
`SystemCallFilter=@system-service @network-io ~@privileged`, empty
`CapabilityBoundingSet=`, etc.). Decisions worth calling out:

- **`After=network-online.target` + `Wants=network-online.target`** on both the main service unit and the migrate/seed units. A plain `After=network.target` would be sufficient for a local-only database; pipetree may use a remote Postgres in `DATABASE_URL`, which requires the network to actually be up (not just configured) before startup. The `Wants=` is load-bearing — without it systemd won't pull the target into the dependency graph.
- **`MemoryMax=2G`**. pipetree runs sharp + libheif inside the same Node process during photo-uploaded daily logs; peak memory during multi-photo submission processing can spike above 1G. 2G gives headroom without being unrealistic. Operators can override via drop-in if they need different.
- **`RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK`** — `AF_UNIX` stays in the allowlist because Postgres-local-socket connections (peer auth on `/var/run/postgresql/.s.PGSQL.5432`) go over `AF_UNIX`. Without it, local Postgres connections break. Same for Prisma's engine binary IPC with the Node process.
- **`SystemCallFilter` is a known watchpoint.** `@system-service @network-io ~@privileged @chown` may need additional classes (`@thread`, `@resources`) for sharp's threaded image conversion or libheif's HEIF/HEIC decoding. Verify by running the service under the filter and grepping journald for `SystemCall:` denials; extend the allowlist as observed. Not a contract decision — implementation-phase tuning.

## Versioning + tagging

The human-dispatched `Release` workflow
(`.github/workflows/release.yml`) is the sole release entry point —
no auto-fire on push, no tag-push trigger. A maintainer dispatches
it; the `bump` input defaults to `auto` (git-cliff classifies the
unreleased conventional commits per `cliff.toml`'s
`commit_parsers`), with explicit `patch` / `minor` / `major`
overrides.

Releasing takes two deliberate acts, dispatch and merge, because the
version bump reaches `main` the same way every other change does — as
a pull request. `main` is protected by the `main-protection` ruleset
(committed at `.github/rulesets/main-protection.json`) with no bypass
actors; nothing pushes it directly, the release bot included.

1. **Dispatch** — the `propose` job computes the next version (`git-cliff --bumped-version` on `auto`, or npm's semver math when a level is given), writes `package.json` + `package-lock.json`, prepends the new `CHANGELOG.md` section, and pushes a `chore/release-<version>` branch. It writes nothing to `main` and opens no PR: GitHub doesn't run `pull_request` workflows for a PR opened by `GITHUB_TOKEN`, so a bot-opened release PR could never satisfy its own required checks. The run summary carries a one-tap compare link with the title pre-filled.
2. **Review** — the release PR is gated by the same `quality` + `build` + `Validate PR title` checks as any other change, running against the exact tree that will be tagged. That's why the release workflow carries no copy of the check suite. Curate the changelog section here if the generated entries need editing; the Release notes are extracted from `CHANGELOG.md` as merged.
3. **Merge** — the squash-merge is the human gate. Its commit subject (`chore(release): <version>`) is what triggers the `publish` job.
4. **Publish** — `publish` verifies that the subject's version matches `package.json`, creates the annotated tag, and cuts a source-only GitHub Release from the changelog section. No distribution artifact is attached — RPM builds happen downstream from the tag (see "Model"). Re-running it after a partial failure is a no-op once the tag exists.

Tags are immutable once created: the `release-tags-immutable` ruleset
(`.github/rulesets/release-tags.json`) blocks updating or deleting
`v*`, for everyone. Creation is unrestricted, which is what lets
`publish` tag with the built-in token and no bypass. A movable tag
would let one version number name two different sets of bits — the
exact confusion version numbers exist to prevent when a downstream
pipeline builds an RPM from a tag.

Bump magnitude per the Angular type set (matching `.commitlintrc.js`
and `cliff.toml`):

| Type | Bump |
|---|---|
| `feat` | minor |
| `fix`, `revert` | patch |
| `refactor`, `perf`, `ci`, `build`, `docs`, `test`, `chore` | none (no release) |

To release a window that holds only no-bump types — a `chore(deps)`
security update, say — dispatch with an explicit `patch` / `minor` /
`major` level. That path computes the version with npm rather than
git-cliff's classification, so it forces the release without an empty
`fix:` commit staged to trick the bump logic.

**Four Node-major pins, gate enforces two.** `.nvmrc` +
`package.json#engines.node` (the two the gate's
node-pin verify step enforces) plus the spec's
`Requires: nodejs24` plus the unit's
`ExecStart=/usr/bin/node-24` (the two that move manually in lockstep
when bumping Node major). The workflow itself doesn't carry a fifth
`NODE_VERSION` env — CI jobs read `.nvmrc` directly via
`actions/setup-node`'s `node-version-file`, on purpose, to avoid
adding a place that could drift. Drift on the manual two is silent —
CI passes, RPM installs, service fails to start under the wrong
node. Bump all four together.

## Production cycle

**First install** (one operator path; `pipetree setup` drives it):

1. Write the Apache vhost at `/etc/httpd/conf.d/pipetree.conf` (or wherever) with `ServerName`, TLS cert paths, log paths, the HTTP→HTTPS redirect, and `Include /usr/share/pipetree/apache-snippet.conf` inside the `<VirtualHost *:443>` block. The snippet ships the ProxyPass plumbing and SSE-safe `ProxyTimeout` so the operator vhost owns only host-specific config.
2. (Optional) Drop in `/etc/systemd/system/pipetree.service.d/notify.conf` with `OnFailure=` if you want failure notification.
3. `sudo dnf install pipetree`. The `%posttrans` detects first install, prints a one-line next-step pointing at `pipetree setup`, and exits without touching the DB or starting the service.
4. `sudo pipetree setup`. The CLI auto-detects the RPM context, reads `/usr/lib/pipetree/default.env` as the template, prompts for `DATABASE_URL` + `BETTER_AUTH_URL`, auto-generates `BETTER_AUTH_SECRET` + `AUTH_PASSWORD_PEPPER` (32-byte hex each), writes `/etc/sysconfig/pipetree` at 0o640 root:pipetree, offers to run `systemctl start pipetree-migrate` → `start pipetree-seed` → `enable --now pipetree.service` in one prompt, AND offers to create the initial admin user (no admins exist on a fresh DB). Decline any prompt to inspect state and proceed manually.
5. (Optional, **only after step 4 completes**) `sudo systemctl enable --now pipetree-upgrade.path` to opt into auto-orchestration on future `dnf upgrade` transactions. **Do not enable this before the first `pipetree setup`.** The Path unit watches `/usr/share/pipetree/package.json`; enabling it before the first install means the path fires the moment `dnf install` writes that file, triggering `pipetree-upgrade.service` against an unconfigured host — `pipetree-migrate.service` runs with an empty `DATABASE_URL` and the install fails mid-flight. Enable after setup or skip entirely if you prefer to drive every upgrade manually with `sudo systemctl start pipetree-upgrade.service`.

**Automation** (ansible / etc.): pre-stage `/etc/sysconfig/pipetree` before `dnf install`, then run `sudo pipetree setup --non-interactive`. Setup honors the existing file, generates only missing secrets, and prints the systemctl commands instead of prompting for orchestration. The orchestration step is then `sudo systemctl start pipetree-upgrade.service` (or rely on `pipetree-upgrade.path` if enabled).

**Upgrade** — two paths, operator's choice:

*Manual (default)*:

```bash
sudo dnf --refresh upgrade pipetree
# `%posttrans` exits with: "Upgrade detected. Apply when ready: sudo systemctl start pipetree-upgrade.service"
sudo systemctl start pipetree-upgrade.service
sudo systemctl status pipetree
curl -sf https://pipetree.example.com/api/health
```

`pipetree-upgrade.service` chains three steps via systemctl:
`pipetree-migrate.service` → `pipetree-seed.service` →
`try-restart pipetree.service`. Operator controls timing. Useful when
an upgrade ships a long migration that the operator wants to schedule
for a quiet window, or when changes to `/etc/sysconfig/pipetree` need
to land between file upgrade and service restart. The pre-upgrade DB
safety snapshot is independent of this chain — captured by the RPM's
`%pre` scriptlet before file replacement, landing at
`/var/backups/pipetree/pipetree-upgrade-from-<old-ver>-<ISO>.db.dump`.

*Auto-orchestrated* (operator opted in once with `sudo systemctl enable --now pipetree-upgrade.path`):

```bash
sudo dnf --refresh upgrade pipetree
# Path unit fires on package.json change, triggers
# pipetree-upgrade.service automatically — visible in journal:
#   journalctl -u pipetree-upgrade.service
curl -sf https://pipetree.example.com/api/health
```

`--refresh` invalidates dnf's cached repo metadata so a just-published
version is visible immediately. In both paths, a failure in any step
(migrate, seed, or restart) fails the unit; subsequent steps don't
run. Host is left with new files on disk and the OLD service still on
OLD schema. Operator investigates via `systemctl status
pipetree-upgrade.service` + journal, fixes, re-runs `sudo systemctl
start pipetree-upgrade.service`.

If something downstream of `%pre` goes catastrophically wrong and
the operator wants to roll the DB back, the pre-upgrade snapshot is
at `/var/backups/pipetree/pipetree-upgrade-from-<old-ver>-<ISO>.db.dump`.
The filename's `<old-ver>` segment tells you exactly which version
to pair with `dnf downgrade pipetree-<old-ver>` for a coherent
code+DB rollback.

**Composite health check**: `sudo pipetree status` reports env-file
presence, required-env presence, DB connectivity, latest applied
migration, service-unit states, Path-unit opt-in state, and
`/api/health` response in one command. Run before AND after each
upgrade for a clear delta.

**Rollback**:

```bash
sudo dnf downgrade pipetree-<previous-version>
# or
sudo dnf history list pipetree
sudo dnf history undo <id>
```

Downgrade triggers `%posttrans` with `$1 -gt 1` (rpm treats downgrade
as install-of-older-version while old is briefly still present), so
the auto-orchestration runs. Concrete behavior:

- **Migrations**: `prisma migrate deploy` applies any unapplied migration in the on-disk migrations folder. The downgraded RPM ships an older — strictly-subset — migrations folder, so all entries are already in `_prisma_migrations`; migrate is a no-op. Migrations themselves are not rolled back. See "Migration backward-compatibility" above for the forward-only invariant.
- **Seed**: re-runs the older RPM's `bin/seed.js`. The seed only writes the singleton `Settings` row — closed-set lookups are Postgres enums baked into the schema and the attachment policy tables collapsed into code-side maps in `src/lib/enum-metadata.ts`. `seedSettings` is SELECT-then-create-if-missing on `id = 1`, so a downgrade re-run is genuinely a no-op (the row exists, the seed returns early). Operator-set settings are never overwritten by the seed.

**Secret rotation**:

`sudo pipetree setup --rotate` regenerates every secret in the
`SECRET_KEYS` set (currently `BETTER_AUTH_SECRET` and
`AUTH_PASSWORD_PEPPER`) and rewrites `/etc/sysconfig/pipetree`.
Without `--rotate`, re-running setup preserves existing secrets and
reports them under `Preserved secrets:` in the summary. Rotation
invalidates all existing sessions (`BETTER_AUTH_SECRET`) or all
existing passwords (`AUTH_PASSWORD_PEPPER`) — see
[`auth.md`](platform/auth.md) for the dual-pepper
pattern that handles graceful pepper rotation.

After rotating, restart the running service to pick up the new
values: `sudo systemctl restart pipetree.service`.

## Backup / restore

**Three independent sections, six commands, no atomic bundle.** Each
section has its own filename pattern, its own retention bucket, and
its own restore path. Forcing them into one artifact is the lie of
"atomic backup" — DB, data, and env/sysconfig have independent
lifecycles, and surgical recovery (just-DB, just-data, just-sysconfig)
is the common shape.

| Section | Cadence | Size | What changes it | Backup command | Restore command |
|---|---|---|---|---|---|
| **DB** | Constant writes | ~12 MB | Operator submissions, migrations | `backup:db` | `restore:db` |
| **Data** | Mostly write-once (photo uploads) | 3+ GB | Operator uploads | `backup:data` | `restore:data` |
| **Env/sysconfig** | Rare (rotations) | ~2 KB | Operator secret rotation | `backup:sysconfig` | `restore:sysconfig` |

The RPM ships **one** automated capture: a pre-upgrade DB snapshot in
the `%pre` scriptlet (DB-only because migrate/seed/restart only touch
the DB). Beyond that, all scheduling is operator-controlled — pipetree
provides the CLI, the operator owns timer/cron/cadence policy.

Building blocks (`pg_dump`, `tar`) are exposed via the runtime check,
not declared as hard `Requires:` — operators running remote Postgres
often manage DB backups at the database tier and don't want the
postgresql client tools installed locally.

### `BACKUP_PATH` — RPM ships a default, dev opts in

All six commands read `process.env.BACKUP_PATH` and hard-error if
it's unset (no platform-specific fallback in code — `BACKUP_PATH`
comes from the deployment's packaging layer):

- **Fedora RPM**: `packaging/default.env` ships `BACKUP_PATH=/var/backups/pipetree`. systemd's `EnvironmentFile=` loads it before exec; the tmpfiles.d snippet pre-creates the dir at `0700 pipetree:pipetree`. Operators who want backups elsewhere (a ZFS dataset, `/mnt/<wherever>`) override in `/etc/sysconfig/pipetree`. Backups work out of the box on a default install.
- **Dev source tree**: `.env.example` documents the var as a comment but doesn't ship a value — dev backups are opt-in.

Per-command escape hatch: each command takes a positional absolute
path that bypasses `BACKUP_PATH` and retention. For one-off "back
this up to /tmp" usage, same shape as `pg_dump -f`. Restore commands
likewise take absolute paths as-is; relative paths resolve against
`BACKUP_PATH`.

### Retention via `BACKUP_KEEP_LAST`

After each `backup:*` write to the canonical filename series, older
entries matching the section's filename pattern are pruned to
`$BACKUP_KEEP_LAST` (default 7). Each section has **its own
independent retention bucket** — they share a config knob (the env
var) but not a count budget. Up to N of each can coexist in the
same dir.

| Series | Filename pattern |
|---|---|
| `backup:db` operator series | `pipetree-<ISO>.db.dump` |
| `backup:data` operator series | `pipetree-<ISO>.data.tar.gz` |
| `backup:sysconfig` operator series | `pipetree-sysconfig-<ISO>.env` |
| `%pre` RPM-lifecycle series | `pipetree-upgrade-from-<old-ver>-<ISO>.db.dump` |

Set `BACKUP_KEEP_LAST=0` to disable pipetree-managed retention
entirely (typical when pointing `$BACKUP_PATH` at a ZFS dataset with
its own snapshot lifecycle, or when operator-owned cron is doing
`tmpfiles.d` aging). The RPM-lifecycle series is NOT affected by this
knob — it has a hardcoded keep-last-5 baked into the `%pre`
scriptlet, since those are RPM-internal safety artifacts, not part of
the operator-controlled backup discipline.

### Concurrency

All six commands share a `flock`-based lock at `/run/pipetree/backup.lock`
(RPM) or `$TMPDIR/pipetree-backup.lock` (dev). A `restore:data` can't
race a `backup:db` even though they touch different state — one
pipetree CLI mutation at a time. Stale locks (holder PID dead,
`kill(pid, 0)` returns ESRCH) are reclaimed; live holders abort with
the holder's PID.

### `pipetree backup:db [path]`

```bash
sudo pipetree backup:db                                    # → $BACKUP_PATH/pipetree-<ISO>.db.dump
sudo pipetree backup:db /mnt/nas/                          # directory → auto-names pipetree-<ISO>.db.dump inside it
sudo pipetree backup:db /mnt/nas/pipetree.db.dump          # explicit file; one-off, bypasses BACKUP_PATH + retention
```

`pg_dump --format=custom --no-owner --no-privileges` of `$DATABASE_URL`.
Custom format is `pg_restore --clean --if-exists`-compatible regardless
of role/owner assumptions on the restore host. Pre-flight: `pg_dump`
availability + client major ≥ server major + free disk ≥ estimated
size × 1.2.

### `pipetree backup:data [path]`

```bash
sudo pipetree backup:data                                  # → $BACKUP_PATH/pipetree-<ISO>.data.tar.gz
sudo pipetree backup:data /mnt/nas/pipetree.data.tar.gz    # one-off
```

`tar -czf` of `$STORAGE_PATH` (default `/var/lib/pipetree/storage/`,
follows env override). Captures user-uploaded files (photos, JSAs,
attachments) AND in-flight upload staging chunks under
`submissions/<id>/.uploads/`. Storage writes are atomic via the
`.tmp + rename` helper in [`src/lib/files/atomic-write.ts`](../src/lib/files/atomic-write.ts),
so concurrent uploads can't land partial files in the tarball.
**Intentionally excluded:** the rest of `/var/lib/pipetree/` outside
`storage/` (Prisma engine cache, sharp/libvips cache, anything else
`$HOME`-derived) — all regeneratable on first use. No risk of stale
engine caches contaminating a restore on a different glibc.

Pre-flight: `tar` availability + free disk ≥ estimated size × 1.2.

### `pipetree backup:sysconfig [path]` (RPM only)

```bash
sudo pipetree backup:sysconfig                                  # → $BACKUP_PATH/pipetree-sysconfig-<ISO>.env
sudo pipetree backup:sysconfig /mnt/nas/sysconfig.env           # one-off
```

`fs.copyFile` of `/etc/sysconfig/pipetree` → destination, chmod 0600
on the artifact. Tighter than the live file (which is 0640 root:pipetree
for service-user group-read); the backup is operator-facing and the
service never touches it. RPM-only — sysconfig is the operator's
secrets file at a fixed absolute path that doesn't exist on a dev
host.

Cadence is rotation-driven, not scheduled: snap before edit, then
rotate, then `systemctl restart pipetree.service`.

### `pipetree restore:db [path]`

```bash
# No path → interactive picker over the $BACKUP_PATH series (newest-
# first, with size + timestamp); --latest skips the picker. The typed-
# filename confirm still fires before the wipe in every case.
sudo pipetree restore:db
sudo pipetree restore:db --latest

# Relative paths resolve against $BACKUP_PATH. Timestamp shape is
# the CLI's sanitized ISO — `:` and `.` swapped for `-`, trailing
# `Z` stripped — so milliseconds appear as the final `-<ms>` segment.
sudo pipetree restore:db pipetree-2026-05-11T19-30-45-123.db.dump
sudo pipetree restore:db pipetree-upgrade-from-2.97.0-2026-05-26T13-13-49.db.dump

# Absolute paths work as-is
sudo pipetree restore:db /mnt/nas/pipetree.db.dump
```

`pg_restore --clean --if-exists --no-owner --no-privileges` against
`$DATABASE_URL`. **Destructive** — wipes the existing schema/data
and replays from scratch. Service coordination is operator-owned:
typical pattern is `sudo systemctl stop pipetree && sudo pipetree
restore:db … && sudo systemctl start pipetree`, or restoring into a
quiesced install.

### `pipetree restore:data [path]`

```bash
sudo pipetree restore:data                # picker over $BACKUP_PATH (newest-first)
sudo pipetree restore:data --latest       # newest .data.tar.gz, no picker
sudo pipetree restore:data pipetree-2026-05-11T19-30-45-123.data.tar.gz
sudo pipetree restore:data /mnt/nas/pipetree.data.tar.gz
```

**Destructive** — `fs.rm -rf` of `$STORAGE_PATH`, then `tar -xzf`
into the dir. Safe-path guard refuses to wipe system paths (`/`,
`/var/lib`, etc.) even if `STORAGE_PATH` is misconfigured.

### `pipetree restore:sysconfig [path]` (RPM only)

```bash
sudo pipetree restore:sysconfig                # picker over $BACKUP_PATH (newest-first)
sudo pipetree restore:sysconfig --latest       # newest snapshot, no picker
sudo pipetree restore:sysconfig pipetree-sysconfig-2026-05-11T19-30-45-123.env
sudo pipetree restore:sysconfig /mnt/nas/sysconfig.env
```

Writes the snapshot back at the canonical `0640 root:pipetree`. Does
NOT restart the service — operator runs `sudo systemctl restart
pipetree.service` afterward to pick up the new env (already-running
instances keep their pre-restore values until restarted).

### Typed-filename confirm (all three restores)

All three `restore:*` commands prompt:

```text
Type the backup filename to confirm:
```

The operator must type the exact basename of the source file.
**Mandatory; no bypass flag.** Wrong input → abort, no changes.
Restore is destructive enough that the type-the-filename pattern is
the deliberate-enough confirmation; automation either supplies stdin
or doesn't run restore.

### Pre-upgrade DB snapshot (automatic, RPM `%pre`)

The RPM's `%pre` scriptlet captures a DB snapshot on every upgrade
transaction (`$1 == 2` — install-of-new-while-old-still-present),
using the OUTGOING CLI before file replacement:

```bash
/usr/bin/pipetree backup:db /var/backups/pipetree/pipetree-upgrade-from-<old-ver>-<ISO>.db.dump
```

**Why `%pre` and not the orchestration unit:**

- The dump is labeled by the version being DEPARTED, derived from `rpm -q` at scriptlet time. Unambiguous version↔state pairing — the filename tells you exactly which `dnf downgrade` version to pair with.
- The dump is a HARD pre-requisite for the upgrade. If pg_dump fails (DB unreachable, disk full), `%pre` returns non-zero, dnf aborts the transaction, the outgoing version stays installed. Operator investigates, fixes, retries.
- Symmetric on downgrade. `dnf downgrade pipetree-2.97 from 2.98` also fires 2.97's `%pre` with `$1 == 2`, capturing 2.98's state labeled as such.
- Old CLI dumps old DB. During `%pre`, the on-disk binary is still the outgoing version — the canonical reader of the outgoing schema.

**Escape hatch** (rare — for genuine emergency, e.g. CLI itself
broken): `dnf install --setopt=tsflags=noscripts`.

**Feature-detect for cross-major upgrades**: the `%pre` scriptlet
probes `/usr/bin/pipetree --help` for `backup:db` before invoking
it. If the outgoing CLI predates the subcommand (the canonical case
is the v2.97 → v3.0 transition, since v2.97 had only the bundled
`pipetree backup`), the scriptlet prints a directive and SKIPS the
auto-snapshot rather than aborting the upgrade. Operator wanting a
rollback target for that one-off transition runs a manual safety
backup against the outgoing CLI's surface first. From the next
upgrade onward the new CLI is on disk and the auto-snapshot
resumes.

**Retention**: keep-last-5 of the `pipetree-upgrade-from-*.db.dump`
series, hardcoded in the `%pre` scriptlet. The `upgrade-from-` prefix
is deliberately distinct from the operator-invoked `backup:db`
filename pattern so the two retention buckets never glob-overlap.

### Rollback workflow

Pre-upgrade DB snapshot recovers from migrate/seed failure (or any
in-transaction failure). True rollback — code + DB together — is a
two-step operator procedure:

```bash
sudo pipetree restore:db /var/backups/pipetree/pipetree-upgrade-from-<old-ver>-<ISO>.db.dump
sudo dnf downgrade pipetree-<old-ver>
```

The dump filename tells the operator exactly which `dnf downgrade`
version to pair with — that's the load-bearing piece of the `%pre`
labeling. No `pipetree rollback` wrapper command; `restore:db` is
first-class and the operator runs the two-step explicitly.

### Out of scope (operator concerns)

These belong outside the pipetree CLI:

- **Cadence policy.** pipetree ships no backup timers. Operator schedules `backup:db` (e.g. daily), `backup:data` (e.g. weekly, or never if relying on ZFS snapshots), and `backup:sysconfig` (manual on rotation) on whatever cadence makes sense for their deployment.
- **Retention beyond `BACKUP_KEEP_LAST`.** Off-host shipping rotation, monthly archives, etc. pipetree's count-based retention is intentionally simple; richer policies are operator territory.
- **Off-host shipping.** `rsync` / `rclone` / vendor-managed backup pulls from `$BACKUP_PATH` to wherever the operator's disaster-recovery target is.
- **Encryption at rest.** Filesystem-level (`fscrypt`, LUKS) or off-host destination encryption. Out of CLI scope.
- **Point-in-time recovery.** Requires WAL archiving (`pgBackRest`, `Barman` territory). Overkill for solo-prod scale; not addressed here.
- **Verification drills.** "Did this backup actually restore?" is operator discipline — periodic restore-to-a-test-database is the canonical drill. The package ships no automated verifier.

## What's not in this doc

These belong to the production environment:

- Deploy trigger (operator command, scheduled `dnf upgrade`, etc.)
- dnf repo hosting (artifact retention, key rotation cadence)
- Backup retention, off-host shipping, encryption at rest, point-in-time recovery, restore-verification drills (see "Backup / restore" above)
- Post-upgrade observability beyond `/api/health` (uptime monitoring, alert routing)
- TLS termination + certificate lifecycle on Apache
- Service-account credential rotation cadence

This contract describes what the repository provides and what the
host needs. The production environment decides how to assemble those
into a running service.
