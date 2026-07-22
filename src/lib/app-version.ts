/**
 * Single source of truth for the running app's version. Re-exports
 * `package.json#version` so the CLI, the backup manifest, and any
 * other version-aware code path read from one place.
 *
 * Why not an env var: the prior shape was `process.env.APP_VERSION ??
 * "0.0.0"`, which silently fell through to "0.0.0" because nothing set
 * APP_VERSION at runtime (not in default.env, not in /etc/sysconfig,
 * not in the systemd unit). Every backup manifest in prod wrote
 * `"app_version": "0.0.0"`, and restore's major-version compatibility
 * check became vacuous (parseInt("0".split(".")[0]) === 0 always).
 *
 * Why package.json directly: the release pipeline bumps
 * package.json#version via `npm version <BARE> --no-git-tag-version`
 * before rpmbuild. The bundle that ships in the RPM (server.js,
 * bin/pipetree.js, bin/seed.js — all esbuild-bundled) inlines this
 * file at build time, so the runtime constant matches the RPM's
 * version exactly. In dev (`tsx src/cli/index.ts`) it reads the live
 * checked-out package.json. No env-var coordination required.
 */
import pkg from "../../package.json" with { type: "json" };

export const APP_VERSION: string = pkg.version;
