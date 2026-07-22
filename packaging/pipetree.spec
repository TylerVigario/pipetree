# pipetree.spec
#
# Operations platform for crossbore CCTV pipe inspection.
# Next.js 16 + Postgres via Prisma, better-auth sessions, real-time
# SSE transport for the submission editor, sharp + libheif image
# processing for daily-log photo uploads.
#
# Build model: rpmbuild itself drives the Next build inside the
# build section. CI invokes `rpmbuild -ba` on a self-hosted runner
# on the prod host, so native bindings (@node-rs/argon2, sharp,
# libheif-js, Prisma engines) match the prod runtime's glibc
# exactly. The spec IS the build definition — no pre-built tarball.

%global         appuser   pipetree
%global         appgroup  pipetree

# All units the spec's %%systemd_post/_preun/_postun trio operates on.
# MUST be a single physical line — rpm's %%{?*} expansion in the
# systemd-rpm-macros only consumes first-line args. Pre-2.85.2 the
# scriptlets used backslash-continuation across four lines, which
# silently passed only `pipetree.service` to the macro; continuation
# lines fell outside the macro's `if [...]; then ... fi` body and
# bash tried to execute the timer names as commands → exit 127 in
# %%preun on every upgrade transaction, causing the prior version's
# erase to abort and leaving a ghost rpmdb entry. Side effect: the
# timer install-hooks never fired — preset file shipped, never honored.
# The single-line %%global is the canonical fix per the Fedora
# Packaging Guidelines.
%global         pipetree_units pipetree.service pipetree-notifications-dispatch.timer pipetree-submissions-lock-overdue.timer pipetree-uploads-sweep.timer pipetree-files-sweep.timer

# Disable brp-mangle-shebangs. node_modules ships scripts with
# various shebangs (#!/usr/bin/env node, etc.) that aren't ours
# to police.
%global         __brp_mangle_shebangs %{nil}

# Skip Python bytecompilation BRP. node_modules occasionally ships
# .py helpers (gyp, etc.) that aren't intended for Fedora's pyc-
# compile pass.
%global         __brp_python_bytecompile %{nil}

# Disable debuginfo extraction. find-debuginfo iterates every ELF
# in the buildroot and dies on stripped upstream binaries that
# have no GNU build-id note or DWARF info — the @sentry/cli Rust
# binary, the @node-rs/argon2 .node binding, sharp's libvips
# bundle, libheif's prebuilt .node, and the Prisma engines. We
# don't own those binaries; nothing to debug-package. Skipping the
# whole debuginfo subpackage concept fits a JS app that vendors
# third-party prebuilds.
%global         debug_package %{nil}

# Skip the strip BRP for the same reason: we don't build native
# binaries locally, only vendor prebuilt ones. Stripping is a
# no-op on stripped-upstream files and would just churn timestamps.
%global         __strip /bin/true

# Drop the RPM payload compression from the Fedora default
# (w19.zstdio — zstd at max level) to w7.zstdio. The default is
# tuned for distro-scale bandwidth + mirror storage; we publish
# to a LAN-only private repo serving one or two hosts. For a
# ~160 MB tree of mostly JS, w7 is ~5x faster to compress and
# ~2-5% larger on disk — a few MB hit that's invisible against
# the dispatch frequency and download surface of a private repo.
# Package-local override (no /etc/rpm/macros leakage to other
# packages that haven't measured this trade-off).
%global         _binary_payload w7.zstdio

Name:           pipetree
Version:        %{?_version}%{!?_version:0.0.0}
Release:        1%{?dist}
Summary:        Operations platform for crossbore CCTV pipe inspection

License:        Proprietary
URL:            https://github.com/Vigario-Technology-Solutions/pipetree
Source0:        %{name}-%{version}.tar.gz
# Source1 is the sysusers.d snippet, copied into rpmbuild/SOURCES/
# by the workflow alongside the source tarball. The
# sysusers_create_package macro (called in the pre scriptlet below)
# reads it at build time and inlines the content into the pre
# scriptlet.
Source1:        %{name}.sysusers

# Arch-dependent: native bindings under node_modules (sharp,
# libheif-js, @node-rs/argon2, Prisma engines) make the whole RPM
# x86_64-specific. Other arches would need a parallel build
# pipeline. Declaring x86_64 (rather than noarch) makes the RPM
# honest about what it can run on and lets rpmbuild's BRP checks
# pass.
BuildArch:      x86_64

# Build deps. Node 24 + npm to run npm ci + next build.
# systemd-rpm-macros provides the systemd_post / preun / postun
# scriptlet helpers and sysusers_create_package expanded below.
# (Comments avoid leading `%` on macro names because rpm's macro
# engine expands % even inside comments unless escaped with %%.)
BuildRequires:  nodejs24
BuildRequires:  nodejs24-npm
BuildRequires:  systemd-rpm-macros

# Runtime — pin the Fedora parallel-install nodejs24 package by
# exact name. The unversioned `nodejs` package on F43 is v22; a
# soft `nodejs >= 24` Requires would resolve in surprising ways.
# The service unit's ExecStart hardcodes /usr/bin/node-24 to match.
Requires:       nodejs24
# sysusers_create_package in pre calls systemd-sysusers, which lives
# in the systemd package. The other scriptlets use systemd_* macros
# (post/preun/postun) and posttrans uses systemctl directly for the
# four-step migrate/seed/restart orchestration — declare systemd
# for every phase that touches it.
Requires(pre):  systemd
Requires(post): systemd
Requires(preun): systemd
Requires(postun): systemd
Requires(posttrans): systemd
# httpd / mod_ssl deliberately NOT in Requires — reverse proxy + TLS
# are operator concerns. The package ships an Apache snippet at
# /usr/share/<pkg>/ that operators can Include from their own vhost,
# but doesn't dictate that Apache is the proxy. shadow-utils
# similarly omitted: sysusers.d uses systemd-sysusers, not useradd.
# postgresql-server omitted because Postgres may run remote;
# Requires-ing it would install it locally even when not wanted.

%description
Operations platform for crossbore CCTV pipe inspection. Operators
enter typed inspection data in the field; the system derives a live
infrastructure graph from those entries; PMs resolve problems inline
on that graph.

The Next.js application runs under a custom server entrypoint for
graceful shutdown of long-lived SSE streams, backed by Postgres via
Prisma, better-auth sessions, sharp + libheif for photo processing,
and Sentry for error + performance monitoring. The operational CLI
(/usr/bin/pipetree) drives first-install bootstrap, scheduled
maintenance, backup/restore, and upgrade orchestration.

Operator-owned, not shipped here: the Apache vhost (TLS, ServerName,
log paths), the env override at /etc/sysconfig/pipetree, the
Postgres database, and any OnFailure notification drop-in. The
full operator-side contract and per-command reference live in the
upstream repository (see URL above).


%prep
%setup -q


%build
# Run the app's own build pipeline.
#
# Do NOT export NODE_ENV=production before `npm ci`. npm treats
# NODE_ENV=production as implicit --omit=dev, which strips
# husky/tsx/eslint/typescript/etc. — but the package's `prepare`
# script unconditionally invokes `husky`, so the install dies with
# "husky: command not found" before the build ever starts. Next.js
# sets NODE_ENV=production itself for `next build`; the spec
# doesn't need to pre-set it.
#
# HUSKY=0 is the canonical husky-in-CI pattern (per husky's own
# README): the husky binary detects the env var, prints a notice,
# exits 0. The prepare script becomes a no-op without us having to
# patch package.json.
#
# Client-side per-deploy config (Google Maps client key) does NOT
# bake at build time — `next build` would inline any NEXT_PUBLIC_*
# value into every shipped client bundle, which means the source
# repo's secret would ride along to every operator who consumes the
# RPM. Instead the dashboard layout reads
# `GOOGLE_MAPS_API_KEY_CLIENT` per-request (server-only) and
# embeds the value into the RSC stream via a context provider; the
# value travels per-deploy, never in the shipped artifact. See
# src/components/maps-api-key-context.tsx + src/lib/client-config.ts.
#
# Sentry DSN + org/project slug arrive as BUILD-time env (plain
# Actions variables passed via the workflow's rpmbuild env block —
# non-secret identifiers per Sentry's model) and get inlined into
# the bundles by this `npm run build`; src/lib/sentry-config.ts
# documents the mechanism. Unset → empty → the RPM ships with
# Sentry disabled. The only Sentry CI secret is SENTRY_AUTH_TOKEN
# (write access for sourcemap upload during `next build`), passed
# the same way.
export CI=true
export HUSKY=0

npm ci --prefer-offline --no-audit --no-fund
npm run build

# Strip devDependencies after the build completes. The build
# pipeline consumes tsx / typescript / esbuild / eslint / vitest /
# @serwist/cli / tailwindcss / @tailwindcss/postcss / @types/* /
# react-email / etc.; none are needed at runtime. server.js,
# bin/pipetree.js, and bin/seed.js are esbuild-bundled and self-
# contained against the runtime node_modules; the migrate
# oneshot's `/usr/bin/node-24 node_modules/.bin/prisma migrate
# deploy` survives the prune because prisma lives in
# `dependencies` (not devDeps). Sheds ~200 MB / 400+ packages
# from /usr/share/pipetree/node_modules in the resulting RPM.
# --omit=dev is the canonical flag (npm@8+); --no-audit /
# --no-fund match the npm ci flags above.
npm prune --omit=dev --no-audit --no-fund


%install
# App tree — everything the runtime needs lives under /usr/share/<pkg>/.
# Use `cp -al` (hardlink instead of copy-content) for the big trees.
# BUILD/ and BUILDROOT/ live on the same filesystem under
# $RUNNER_TEMP/rpmbuild, so hardlinks are valid and shed the ~200 MB
# of IO that a plain copy of node_modules + .next would incur. Safe
# here because we've disabled every BRP that mutates files in place
# (__brp_mangle_shebangs, __strip, debug_package) — nothing further
# down the build pipeline rewrites a file in BUILDROOT that would
# inadvertently mutate the BUILD-tree original via the shared inode.
install -d %{buildroot}%{_datadir}/%{name}
cp -al server.js .next public node_modules package.json package-lock.json \
    bin prisma prisma.config.ts \
    %{buildroot}%{_datadir}/%{name}/

# Strip build-time cache and replace with a symlink into /var/cache.
# Next's incremental cache (ISR, image opt, fetch cache) writes to
# `.next/cache/` relative to the running app's cwd at runtime. The
# app tree under /usr/share is read-only at runtime (systemd
# ProtectSystem=strict). Without this symlink Next would try to
# write into a RO directory and silently degrade cache behavior.
# CacheDirectory= in the service unit creates /var/cache/<pkg> at
# 0750 pipetree:pipetree on activation, so the
# symlink target exists and is writable for the service user.
rm -rf %{buildroot}%{_datadir}/%{name}/.next/cache
ln -s /var/cache/%{name} %{buildroot}%{_datadir}/%{name}/.next/cache

# systemd units — main service + migrate oneshot + seed oneshot +
# the opt-in upgrade path/service pair + four operational timers
# (notifications-dispatch, submissions-lock-overdue, uploads-sweep,
# files-sweep).
install -D -m 0644 packaging/%{name}.service \
    %{buildroot}%{_unitdir}/%{name}.service
install -D -m 0644 packaging/%{name}-migrate.service \
    %{buildroot}%{_unitdir}/%{name}-migrate.service
install -D -m 0644 packaging/%{name}-seed.service \
    %{buildroot}%{_unitdir}/%{name}-seed.service
install -D -m 0644 packaging/%{name}-upgrade.path \
    %{buildroot}%{_unitdir}/%{name}-upgrade.path
install -D -m 0644 packaging/%{name}-upgrade.service \
    %{buildroot}%{_unitdir}/%{name}-upgrade.service

# App-internal systemd timers. These three timers are app-internal —
# their schedules are load-bearing behavior, not operator policy.
# notifications:dispatch MUST fire frequently for warning emails to
# land at the right time; submissions:lock-overdue MUST fire for the
# cutoff behavior to work; uploads:sweep is the orphan-file GC the
# storage tree depends on. Ship + auto-enable.
#
# Backup commands are NOT shipped as timers. Cadence + destination
# are entirely operator policy (mirrors the pg_dump-style canonical
# pattern: app ships the CLI methods, operator schedules). The six
# section-scoped commands are:
#
#   pipetree backup:db / backup:data / backup:sysconfig
#   pipetree restore:db / restore:data / restore:sysconfig
#
# Pre-upgrade DB safety snapshots are taken automatically by the
# %pre scriptlet above (DB-only — migrate/seed/restart only touch
# the DB). docs/deployment.md "Backup / restore" covers the
# operator-side scheduling patterns and the rollback workflow.
install -D -m 0644 packaging/%{name}-notifications-dispatch.service \
    %{buildroot}%{_unitdir}/%{name}-notifications-dispatch.service
install -D -m 0644 packaging/%{name}-notifications-dispatch.timer \
    %{buildroot}%{_unitdir}/%{name}-notifications-dispatch.timer
install -D -m 0644 packaging/%{name}-submissions-lock-overdue.service \
    %{buildroot}%{_unitdir}/%{name}-submissions-lock-overdue.service
install -D -m 0644 packaging/%{name}-submissions-lock-overdue.timer \
    %{buildroot}%{_unitdir}/%{name}-submissions-lock-overdue.timer
install -D -m 0644 packaging/%{name}-uploads-sweep.service \
    %{buildroot}%{_unitdir}/%{name}-uploads-sweep.service
install -D -m 0644 packaging/%{name}-uploads-sweep.timer \
    %{buildroot}%{_unitdir}/%{name}-uploads-sweep.timer
install -D -m 0644 packaging/%{name}-files-sweep.service \
    %{buildroot}%{_unitdir}/%{name}-files-sweep.service
install -D -m 0644 packaging/%{name}-files-sweep.timer \
    %{buildroot}%{_unitdir}/%{name}-files-sweep.timer

# tmpfiles.d — pre-creates /var/lib/<pkg>/, /var/lib/<pkg>/storage/,
# storage/branding/, and /var/cache/<pkg>/ at 0750 pipetree:pipetree
# (plus the backup root + /run/<pkg> at 0700).
install -D -m 0644 packaging/%{name}.tmpfiles.conf \
    %{buildroot}%{_tmpfilesdir}/%{name}.conf

# sysusers.d snippet (declarative system-user creation)
install -D -m 0644 %{SOURCE1} \
    %{buildroot}%{_sysusersdir}/%{name}.conf

# Preset policy. %%systemd_post (which the %%post scriptlet invokes)
# reads /usr/lib/systemd/system-preset/*.preset to decide what to do
# with each unit on first install. Without an entry, the system
# default (`disable *` on Fedora) wins and %%systemd_post is a no-op.
# Ship the preset so the four app-internal timers actually enable
# on first install — the "auto-enabled by %%systemd_post" claim in
# docs/deployment.md is only true with this file shipped.
# (% escaped as %% per the rule in the BuildRequires comment block —
# rpm expands % even in comments unless doubled.)
install -D -m 0644 packaging/%{name}.preset \
    %{buildroot}%{_presetdir}/50-%{name}.preset

# Apache reverse-proxy snippet — read-only, NOT in /etc/httpd/conf.d/.
# Operator Include's it from their own vhost (which owns TLS, domain,
# log paths). Lives in /usr/share/<pkg>/ next to other arch-indep
# app data the operator may reference.
install -D -m 0644 packaging/apache-snippet.conf \
    %{buildroot}%{_datadir}/%{name}/apache-snippet.conf

# Canonical default env — read-only, RPM-owned. The systemd unit
# loads this first, then optionally /etc/sysconfig/%%{name} for
# operator overrides (which the RPM does not ship).
install -D -m 0644 packaging/default.env \
    %{buildroot}%{_prefix}/lib/%{name}/default.env

# CLI wrapper at /usr/bin/pipetree. Small bash script that sources
# the two-layer env and execs node-24 against the bundled CLI core
# at /usr/share/<pkg>/bin/pipetree.js.
install -D -m 0755 packaging/pipetree \
    %{buildroot}%{_bindir}/pipetree


%pre
# Declarative user creation via systemd-sysusers. The macro reads
# the sysusers.d snippet at BUILD time and inlines its content into
# this scriptlet as a heredoc fed to `systemd-sysusers --replace=...`.
# At install time, no separate file lookup is needed — the spec is
# self-contained in the pre scriptlet.
%sysusers_create_package %{name} %{SOURCE1}

# Pre-upgrade DB snapshot. Runs only on upgrade ($1 == 2); first
# install ($1 == 1) has no prior state.
#
# Critical timing: %pre fires BEFORE the new RPM's files replace the
# old ones on disk. So /usr/bin/pipetree at this point is still the
# OUTGOING version — the canonical reader of the outgoing schema.
# pg_dump's custom format is forward-compatible enough that the new
# CLI could do the dump too, but the old-CLI-dumps-old-DB pairing is
# the legible mental model and avoids any "did the new CLI mis-read
# the old schema" failure mode.
#
# Filename embeds the outgoing version (from rpm -q):
#
#   /var/backups/pipetree/pipetree-upgrade-from-<old-ver>-<ISO>.db.dump
#
# So the rollback pair is unambiguous:
#
#   sudo pipetree restore:db /var/backups/pipetree/pipetree-upgrade-from-<old-ver>-<ts>.db.dump
#   sudo dnf downgrade %{name}-<old-ver>
#
# The `upgrade-from-` prefix is deliberately distinct from the
# operator-invoked `backup:db` filename pattern (pipetree-<ISO>.db.dump)
# so the two retention buckets never glob-overlap.
#
# Feature-detect first: the OUTGOING CLI may pre-date the
# `backup:db` subcommand (the upgrade FROM the last release that
# only had the bundled `pipetree backup` is the canonical such
# case). Probing `pipetree --help` for the subcommand name rather
# than parsing the version keeps this resilient to any future
# renames. When unsupported: print a directive pointing the operator
# at a manual safety snapshot and SKIP the auto-dump. This is by
# design — the one-time transition doesn't justify a compat shim,
# and a hard-fail here would block the upgrade.
#
# When the subcommand IS supported, the snapshot becomes a hard
# pre-requisite: pg_dump failure aborts the transaction, the
# outgoing version stays installed. Escape hatch for the rare
# CLI-itself-broken case: `dnf install --setopt=tsflags=noscripts`.
#
# /var/backups/pipetree was created by tmpfiles.d on first install
# (0700 pipetree:pipetree); on upgrade it already exists. Root
# scriptlet writes the file as root:root — readable to operator via
# sudo at restore time, distinct from the pipetree:pipetree ownership
# of operator-invoked dumps.
if [ "$1" -eq 2 ]; then
    CURRENT=$(rpm -q --queryformat '%%{VERSION}' %{name} 2>/dev/null)
    if [ -n "$CURRENT" ]; then
        if /usr/bin/pipetree --help 2>/dev/null | grep -qE '^\s*backup:db\b'; then
            BACKUP_DIR=/var/backups/pipetree
            TS=$(date -u +%%Y-%%m-%%dT%%H-%%M-%%S)
            mkdir -p "$BACKUP_DIR"
            /usr/bin/pipetree backup:db \
                "$BACKUP_DIR/pipetree-upgrade-from-${CURRENT}-${TS}.db.dump"
            # Retention: keep the last 5 RPM-lifecycle dumps.
            # Hardcoded (not BACKUP_KEEP_LAST-tunable) — these are
            # internal upgrade safety artifacts, not part of the
            # operator-controlled backup series. Operator wanting
            # more or less history runs `pipetree backup:db` on
            # their own cadence.
            ls -1t "$BACKUP_DIR"/pipetree-upgrade-from-*.db.dump 2>/dev/null \
                | tail -n +6 \
                | xargs -r rm -f
        else
            echo "%{name}: outgoing CLI v${CURRENT} doesn't support 'backup:db' —" >&2
            echo "  skipping auto pre-upgrade DB snapshot." >&2
            echo "  Take a manual safety backup before retrying this upgrade if you" >&2
            echo "  want a rollback target: \`sudo pipetree backup\` (outgoing surface)." >&2
        fi
    fi
fi


%post
# Apply tmpfiles.d immediately — don't wait for next boot.
systemd-tmpfiles --create %{_tmpfilesdir}/%{name}.conf || :

# No SELinux fcontext rules: Apache reverse-proxies to :3000 over
# TCP (governed by the httpd_can_network_connect boolean, not file
# labels), Node accesses the app tree + state in its default service
# domain, and the default labels (usr_t, var_lib_t, var_cache_t,
# etc_t) already permit those accesses. Custom httpd_sys_*_t rules
# would imply Apache reads the file tree directly — it doesn't.

%systemd_post %{pipetree_units}


%preun
%systemd_preun %{pipetree_units}


%postun
# Use the non-restart variant. dnf upgrade / removal of this
# package doesn't restart the running service from rpm scriptlets.
# Restart is driven by %%{name}-upgrade.service — either
# operator-invoked (`sudo systemctl start %%{name}-upgrade.service`)
# or auto-triggered by %%{name}-upgrade.path when the operator has
# enabled that opt-in. Restart-via-rpm-macro would bypass the
# migrate + seed + try-restart ordering the upgrade unit guarantees.
# Pre-upgrade DB snapshot is independent — taken by the %%pre
# scriptlet of the new package, before the file replacement that
# leads here.
#
# The cron timers ride the same lifecycle: don't restart them from
# scriptlets — running cron units would interrupt a sweep mid-flight.
# systemd_postun_with_restart isn't needed because the service units
# are oneshot — there's no long-running process to bounce.
%systemd_postun %{pipetree_units}


%posttrans
# Canonical Fedora pattern: install lands files; data init and
# orchestration are operator-driven. dnf install / upgrade does NOT
# run migrations, refresh seed data, or restart the service from
# this scriptlet. Operator drives the post-transaction step either
# manually (`sudo systemctl start %%{name}-upgrade.service`) or by
# opting into auto-orchestration once (`sudo systemctl enable --now
# %%{name}-upgrade.path` — fires on PathChanged of the package.json
# this RPM ships, triggers %%{name}-upgrade.service which runs the
# migrate + seed + try-restart chain).
#
# The pre-upgrade DB snapshot is NOT in this chain — that's done by
# the %%pre scriptlet of this same package, before file replacement,
# using the OUTGOING CLI. By the time we reach %%posttrans, the safety
# net for `dnf rollback` is already on disk.
#
# Three things posttrans does:
#   1. `systemctl daemon-reload` so the new unit files are visible.
#   2. (Upgrade only) apply preset in enable-only mode to the
#      units list, catching any unit added in this version.
#      %%systemd_post is gated on $1 == 1 (first install) per
#      systemd-rpm-macros — on upgrade it's a literal no-op,
#      doesn't run at all. So a unit shipped for the first time in
#      an upgrade lands in systemd's default state (disabled). The
#      macro's behavior isn't "respects prior systemctl disable
#      decisions" — there's no inspection happening; it just
#      abstains entirely on upgrade. We need to explicitly apply
#      preset to surface new units.
#
#      `--preset-mode=enable-only` is load-bearing: pipetree.service
#      is in the units list (so systemd_postun_with_restart and the
#      other lifecycle macros operate on it) but is intentionally
#      NOT in the .preset file (it's gated on `pipetree setup`
#      having written /etc/sysconfig/pipetree). A plain
#      `systemctl preset` would fall through to the Fedora system-
#      wide default (`disable *`) for unlisted units and disable
#      the running service. enable-only mode applies the preset
#      ONLY in the enable direction — listed-as-enable units get
#      enabled, unlisted units are left alone.
#
#      Tradeoff: `systemctl preset` will also re-enable a unit the
#      operator explicitly disabled but that the .preset file says
#      `enable`. For pipetree's app-internal timers (all of which
#      "should just run" by design), that's the desired posture.
#      If we ever ship a unit operators legitimately want
#      disabled, we'd need a state-tracking approach (per-unit
#      markers under /var/lib).
#   3. Friendly next-step message branched by first-install vs upgrade.
if [ -d /run/systemd/system ]; then
    systemctl daemon-reload
    if [ "$1" -gt 1 ]; then
        systemctl preset --preset-mode=enable-only %{pipetree_units} || :
    fi
    if [ "$1" -eq 1 ]; then
        cat <<'MSG'
First install of %{name}. Next step:

  sudo pipetree setup

This writes /etc/sysconfig/%{name} with auto-generated secrets,
prompts for required values, runs migrations + seed, enables the
service, and offers to create the initial admin user — all in one
flow. Run `pipetree setup --help` for options.
MSG
    elif systemctl is-enabled --quiet %{name}-upgrade.path 2>/dev/null; then
        echo "Upgrade detected. %{name}-upgrade.path will trigger %{name}-upgrade.service shortly."
    else
        cat <<'MSG'
Upgrade detected. The %pre scriptlet has already captured a
pre-upgrade DB snapshot at /var/backups/pipetree/. Apply the
migrate + seed + restart steps when ready:

  sudo systemctl start %{name}-upgrade.service

To auto-run on future upgrades, enable the path unit once:

  sudo systemctl enable --now %{name}-upgrade.path
MSG
    fi
fi


%files
%doc README.md
%dir %{_datadir}/%{name}
%{_datadir}/%{name}/server.js
%{_datadir}/%{name}/.next
%{_datadir}/%{name}/public
%{_datadir}/%{name}/node_modules
%{_datadir}/%{name}/package.json
%{_datadir}/%{name}/package-lock.json
%{_datadir}/%{name}/bin
%{_datadir}/%{name}/prisma
%{_datadir}/%{name}/prisma.config.ts
%{_datadir}/%{name}/apache-snippet.conf
%{_unitdir}/%{name}.service
%{_unitdir}/%{name}-migrate.service
%{_unitdir}/%{name}-seed.service
%{_unitdir}/%{name}-upgrade.path
%{_unitdir}/%{name}-upgrade.service
%{_unitdir}/%{name}-notifications-dispatch.service
%{_unitdir}/%{name}-notifications-dispatch.timer
%{_unitdir}/%{name}-submissions-lock-overdue.service
%{_unitdir}/%{name}-submissions-lock-overdue.timer
%{_unitdir}/%{name}-uploads-sweep.service
%{_unitdir}/%{name}-uploads-sweep.timer
%{_unitdir}/%{name}-files-sweep.service
%{_unitdir}/%{name}-files-sweep.timer
%{_tmpfilesdir}/%{name}.conf
%{_sysusersdir}/%{name}.conf
%{_presetdir}/50-%{name}.preset
%dir %{_prefix}/lib/%{name}
%{_prefix}/lib/%{name}/default.env
%{_bindir}/pipetree


%changelog
* Mon May 11 2026 Tyler Vigario <admin@tylervigario.com> - 0.0.0-1
- Initial package. RPM-as-artifact deploy model — build runs on a
  self-hosted GitHub Actions runner on the prod host, native
  bindings (@node-rs/argon2, sharp, libheif-js, Prisma engines)
  match the production runtime's glibc exactly. Deploy is
  `sudo dnf --refresh upgrade %%{name}` followed by
  `sudo pipetree upgrade` (or opt into auto-orchestration once via
  `sudo systemctl enable --now %%{name}-upgrade.path`). Separate
  migrate + seed oneshots, decoupled from boot — invoked only by
  `pipetree upgrade`.
