import { request } from "node:http";
import { existsSync, accessSync, constants as fsConstants, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Command } from "commander";
import prisma from "@/lib/db";
import { systemctlIsActive } from "../../shared/systemctl";
import { isRpmInvocation } from "../../shared/runtime-mode";
import REQUIRED_ENV from "@/lib/required-env.json";

/**
 * Composite health check. Runs every diagnostic relevant to the
 * current invocation mode and renders a one-line-per-check report.
 *
 * **Dev / RPM aware** — checks are scoped to the context
 * the CLI was invoked from. A `npm run pipetree status` from the
 * source tree must NOT report on prod's systemd state even when
 * run on the prod host; conversely `/usr/bin/pipetree status` is
 * the only invocation that meaningfully reports on the RPM-deployed
 * service.
 *
 * **RPM-mode checks**:
 *   - Env override file (`/etc/sysconfig/pipetree`) presence
 *   - Required-env vars all set in the wrapper's process environment
 *   - STORAGE_PATH writable (uploads land here at runtime)
 *   - Database connection + latest applied migration
 *   - `pipetree.service` active (only unit state worth checking — the
 *     migrate/seed oneshots, upgrade .path unit, and all five
 *     background timers are force-enabled by the RPM's %posttrans
 *     preset, so their enabled state is invariant by design)
 *   - Most-recent backup recency (the value-add signal for "is the
 *     schedule alive" — catches a silently-broken backup chain that
 *     a timer-enabled check would miss)
 *   - /api/health response (loopback to PORT)
 *
 * **Dev-mode checks**:
 *   - `.env` file source — `.env` is the supported path; `.env.local`
 *     applies inconsistently across the project's loaders
 *   - Required-env vars set in the dev process environment
 *   - DATABASE_URL target — refuse to run dev tooling against prod's
 *     DB; recognize the known dev DB names
 *   - Database connection + latest applied migration
 *
 * Exits 0 if every required check passes, non-zero if any required
 * check fails. Mirrors the `occ status` idiom from Nextcloud: one
 * command answers "is this deploy healthy?" — routed to the right
 * deploy.
 */

const RPM_ENV_FILE = "/etc/sysconfig/pipetree";

interface CheckResult {
  name: string;
  ok: boolean;
  detail?: string;
  informational?: boolean;
}

export function register(program: Command): void {
  program
    .command("status")
    .description("Composite health check (dev/RPM-aware): env, DB, schema, services, /api/health")
    .action(async () => {
      try {
        await run();
      } finally {
        await prisma.$disconnect();
      }
    });
}

async function run(): Promise<void> {
  const rpm = isRpmInvocation();
  const checks = rpm ? await rpmChecks() : await devChecks();

  process.stderr.write(
    `Mode: ${rpm ? "RPM-installed" : "dev source-tree"}\n` +
      (rpm
        ? ""
        : "(skipping systemd / sysconfig / upgrade-path checks — those report on prod state)\n"),
  );
  for (const c of checks) {
    const icon = c.ok ? "✓" : c.informational ? "•" : "✗";
    process.stderr.write(`${icon} ${c.name}${c.detail ? ` — ${c.detail}` : ""}\n`);
  }

  const failed = checks.filter((c) => !c.ok && !c.informational).length;
  process.exit(failed === 0 ? 0 : 1);
}

async function rpmChecks(): Promise<CheckResult[]> {
  const checks: CheckResult[] = [];

  checks.push({
    name: "Env override file",
    ok: existsSync(RPM_ENV_FILE),
    detail: RPM_ENV_FILE,
  });

  const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
  checks.push({
    name: "Required env vars",
    ok: missing.length === 0,
    detail:
      missing.length === 0 ? `all ${REQUIRED_ENV.length} set` : `missing: ${missing.join(", ")}`,
  });

  checks.push(checkStoragePathWritable());

  checks.push(await checkDatabase());

  // Only the main app service's active state matters. The migrate /
  // seed oneshots, the upgrade .path unit, and the five background
  // timers are all force-enabled by the RPM's %posttrans preset, so
  // their enabled / boot-installed state is invariant by design and
  // not worth reporting on every run. If a timer's actually failing
  // to fire, the value-add signal is the backup-recency check below
  // — that's the one that catches a silently-broken schedule.
  const mainActive = await systemctlIsActive("pipetree.service");
  checks.push({
    name: "pipetree.service",
    ok: mainActive,
    detail: mainActive ? "active" : "inactive",
  });

  checks.push(checkBackupRecency());

  checks.push(await checkHealth(false));
  return checks;
}

async function devChecks(): Promise<CheckResult[]> {
  const checks: CheckResult[] = [];

  // `.env` is the supported path; `.env.local` applies inconsistently
  // across the project's loaders. Report what's present, but only
  // `.env` counts as a passing check.
  const hasDotEnv = existsSync(".env");
  const hasDotEnvLocal = existsSync(".env.local");
  checks.push({
    name: "Env file",
    ok: hasDotEnv,
    detail: hasDotEnv
      ? hasDotEnvLocal
        ? ".env (.env.local also present)"
        : ".env"
      : hasDotEnvLocal
        ? "only .env.local found — copy to .env for consistent loading"
        : "no .env or .env.local in cwd",
  });

  // Single-tier required list — SMTP_HOST accepts the literal
  // value `stdout` for the dev-mode no-dispatch transport, so the
  // env contract is identical across modes. See mailer.ts.
  const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
  checks.push({
    name: "Required env vars",
    ok: missing.length === 0,
    detail:
      missing.length === 0 ? `all ${REQUIRED_ENV.length} set` : `missing: ${missing.join(", ")}`,
  });

  checks.push(checkDevDatabaseUrl());

  checks.push(await checkDatabase());

  // No /api/health check in dev mode — the dev server may or may
  // not be running and either is fine. The CLI's job in dev is to
  // validate setup, not chase the dev server lifecycle.
  return checks;
}

async function checkDatabase(): Promise<CheckResult> {
  try {
    const rows = await prisma.$queryRaw<
      { migration_name: string }[]
    >`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1`;
    const last = rows[0]?.migration_name ?? "(none applied)";
    return { name: "Database", ok: true, detail: `connected; latest migration: ${last}` };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { name: "Database", ok: false, detail: message.split("\n")[0] };
  }
}

function checkHealth(informational: boolean): Promise<CheckResult> {
  const port = parseInt(process.env.PORT ?? "3000", 10);
  return new Promise((resolveP) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/health", timeout: 5000 }, (res) => {
      let body = "";
      res.on("data", (chunk: Buffer) => {
        body += chunk.toString();
      });
      res.on("end", () => {
        const ok = res.statusCode === 200;
        resolveP({
          name: "/api/health",
          ok,
          detail: ok ? `200 ${body.slice(0, 80)}` : `HTTP ${res.statusCode ?? "?"}`,
          informational,
        });
      });
    });
    req.on("error", (err) =>
      resolveP({ name: "/api/health", ok: false, detail: err.message, informational }),
    );
    req.on("timeout", () => {
      req.destroy();
      resolveP({ name: "/api/health", ok: false, detail: "timeout", informational });
    });
    req.end();
  });
}

/**
 * Verify the configured STORAGE_PATH is writable by the process.
 * Attachment uploads land here at runtime; if it's not writable the
 * service runs but every upload fails late with a confusing FS error.
 * Surfacing it as a status check makes the failure obvious.
 */
function checkStoragePathWritable(): CheckResult {
  const storagePath = process.env.STORAGE_PATH;
  if (!storagePath) {
    return {
      name: "STORAGE_PATH writable",
      ok: false,
      detail: "STORAGE_PATH not set (Required env vars check would have caught this)",
    };
  }
  try {
    accessSync(storagePath, fsConstants.W_OK);
    return { name: "STORAGE_PATH writable", ok: true, detail: storagePath };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { name: "STORAGE_PATH writable", ok: false, detail: `${storagePath}: ${message}` };
  }
}

/**
 * Backup recency. The daily `backup-pipetree.timer` produces
 * `pipetree-*.db.dump` files in `BACKUP_PATH` (default
 * `/var/backups/pipetree`, prod override `/mnt/storage/backups/pipetree`).
 * A backup chain that's gone silent is a live problem — fail the
 * check when the most-recent dump is older than 48h.
 */
const BACKUP_STALENESS_MS = 48 * 60 * 60 * 1000;

function checkBackupRecency(): CheckResult {
  const dir = process.env.BACKUP_PATH ?? "/var/backups/pipetree";
  if (!existsSync(dir)) {
    return {
      name: "Backup recency",
      ok: false,
      detail: `${dir} does not exist`,
    };
  }
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { name: "Backup recency", ok: false, detail: `cannot read ${dir}: ${message}` };
  }
  const dumps = entries.filter((f) => f.startsWith("pipetree-") && f.endsWith(".db.dump"));
  if (dumps.length === 0) {
    return {
      name: "Backup recency",
      ok: false,
      detail: `no pipetree-*.db.dump files in ${dir}`,
    };
  }
  let newestMtimeMs = 0;
  let newestName = "";
  let statSucceeded = false;
  for (const f of dumps) {
    try {
      const s = statSync(join(dir, f));
      statSucceeded = true;
      if (s.mtimeMs > newestMtimeMs) {
        newestMtimeMs = s.mtimeMs;
        newestName = f;
      }
    } catch {
      // Skip unreadable entries — the listing already filtered by
      // name pattern, so an EACCES here is unusual but not fatal
      // unless EVERY entry fails (caught below).
    }
  }
  if (!statSucceeded) {
    // Listing returned dump filenames but none could be stat'd —
    // permission or transient FS issue. Without an mtime we can't
    // determine recency, so report the failure honestly instead of
    // computing "epoch was N hours ago".
    return {
      name: "Backup recency",
      ok: false,
      detail: `${dumps.length} dump(s) found in ${dir} but none stat'd (permission?)`,
    };
  }
  const ageMs = Date.now() - newestMtimeMs;
  const ageH = Math.floor(ageMs / (60 * 60 * 1000));
  const ok = ageMs < BACKUP_STALENESS_MS;
  return {
    name: "Backup recency",
    ok,
    detail: ok
      ? `${newestName} (${ageH}h ago)`
      : `${newestName} is ${ageH}h old (>${BACKUP_STALENESS_MS / 3_600_000}h stale)`,
  };
}

/**
 * Dev-mode guard against pointing at prod's database by accident.
 * The hardcoded "dailies" check matches prod's current DB name (the
 * pre-rename historical value, retained in prod config); if the dev
 * checkout's DATABASE_URL ever ends up there we want a loud error,
 * not a silent prod-mutating dev run. `pipetree_dev` / `pipetree_test`
 * / `pipetree_migrate_check` / `pipetree_prisma_shadow` are the
 * sanctioned dev-side DBs.
 */
const PROD_DB_NAMES = new Set(["dailies"]);
const DEV_DB_NAMES = new Set([
  "pipetree_dev",
  "pipetree_test",
  "pipetree_migrate_check",
  "pipetree_prisma_shadow",
]);

function checkDevDatabaseUrl(): CheckResult {
  const url = process.env.DATABASE_URL;
  if (!url) {
    return {
      name: "DATABASE_URL target",
      ok: false,
      detail: "not set (Required env vars check would have caught this)",
    };
  }
  let dbName: string;
  try {
    const parsed = new URL(url);
    dbName = parsed.pathname.replace(/^\//, "").split("?")[0];
  } catch {
    return { name: "DATABASE_URL target", ok: false, detail: "unparseable" };
  }
  if (PROD_DB_NAMES.has(dbName)) {
    return {
      name: "DATABASE_URL target",
      ok: false,
      detail: `points at prod DB "${dbName}" — refusing to run dev tooling against it`,
    };
  }
  if (DEV_DB_NAMES.has(dbName)) {
    return { name: "DATABASE_URL target", ok: true, detail: dbName };
  }
  return {
    name: "DATABASE_URL target",
    ok: true,
    detail: `${dbName} (unrecognized — neither a known dev DB nor a known prod DB)`,
    informational: true,
  };
}
