import { statfsSync } from "node:fs";
import fs from "fs/promises";
import path from "node:path";
import os from "node:os";
import type { Command } from "commander";
import prisma from "@/lib/db";
import { acquireFileLock } from "../../shared/flock";
import { requireBackupPath } from "../../shared/backup-path";
import { resolveBackupFilePath } from "../../shared/backup-targets";
import { pruneRetentionSeries } from "../../shared/retention";
import { isRpmInvocation } from "../../shared/runtime-mode";
import {
  checkClientNewerOrEqual,
  pgDump,
  pgDumpAvailable,
  pgVersions,
} from "../../shared/postgres-tools";

/**
 * `pipetree backup:db [path]` — pg_dump the configured database to a
 * single custom-format .db.dump file. One of three independent
 * backup commands (`backup:db` / `backup:data` / `backup:sysconfig`)
 * that replaced the v2.97-era bundled `pipetree backup`.
 *
 * Each section has its own cadence and restore scenario:
 *   - DB: ~12 MB, constant writes, schema-versioned, fast.
 *   - Data: 3+ GB, mostly write-once, often on filesystems with
 *           native snapshots — separate concern (`backup:data`).
 *   - Sysconfig: ~2 KB, rotation-driven — separate concern
 *           (`backup:sysconfig`).
 *
 * Why no bundle: the constituent parts have independent lifecycles.
 * One artifact per section means surgical recovery — "migration
 * broke" is `restore:db`, not "restore everything including the
 * storage tree." The pre-dnf-upgrade snapshot via %pre is also DB-
 * only since migrate/seed/restart can't break storage or sysconfig.
 *
 * Destination resolves from the positional path arg or $BACKUP_PATH
 * env var fallback (helper hard-errors with a directive if neither
 * is set). Two output modes:
 *
 *   - `pipetree backup:db` (no args): writes
 *     $BACKUP_PATH/pipetree-<ISO>.db.dump. Retention prune trims the
 *     timestamped series to $BACKUP_KEEP_LAST (default 7) after each
 *     write. Set BACKUP_KEEP_LAST=0 to disable.
 *   - `pipetree backup:db /abs/path/file.db.dump`: one-off absolute
 *     destination. Bypasses BACKUP_PATH and retention (filename
 *     isn't in the canonical timestamp pattern). Used by the RPM's
 *     %pre scriptlet to write
 *     `pipetree-upgrade-from-<old-ver>-<ISO>.db.dump` pre-upgrade.
 *
 * Concurrency: flock against the shared backup lock — same lock the
 * other backup:* and restore:* commands take, so a backup:db can't
 * race a restore:data (and vice versa) even though they touch
 * different state. One pipetree CLI mutation at a time.
 */

const LOCK_PATH = isRpmInvocation()
  ? "/run/pipetree/backup.lock"
  : path.join(os.tmpdir(), "pipetree-backup.lock");

const FILENAME_PATTERN = /^pipetree-\d{4}-\d{2}-\d{2}T[\d-]+Z?\.db\.dump$/;

export function register(program: Command): void {
  program
    .command("backup:db [path]")
    .description(
      "pg_dump the configured database to a .db.dump file. Positional path is absolute " +
        "(one-off destination); without it, falls back to $BACKUP_PATH/pipetree-<ISO>.db.dump.",
    )
    .action(async (pathArg: string | undefined) => {
      try {
        await runBackupDb({ path: pathArg });
      } finally {
        await prisma.$disconnect();
      }
    });
}

interface RunBackupDbOpts {
  path?: string;
}

/**
 * Run a DB backup. Exported so future in-process callers (tests,
 * internal admin routes) can drive it without going through commander.
 */
export async function runBackupDb(opts: RunBackupDbOpts): Promise<string> {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").replace(/Z$/, "");
  let outDir: string;
  let outPath: string;
  let isInRetentionSeries = false;
  if (opts.path) {
    if (!path.isAbsolute(opts.path)) {
      process.stderr.write(
        `✗ backup:db <path> must be an absolute path (got "${opts.path}"). Relative paths depend on the process cwd; pass an absolute path like /tmp/foo.db.dump instead.\n`,
      );
      process.exit(1);
    }
    // A directory (or trailing-slash) target auto-names inside it; a
    // file path is used as-is. No retention prune either way — that's
    // scoped to the canonical $BACKUP_PATH series (the no-arg branch).
    outPath = resolveBackupFilePath(opts.path, `pipetree-${timestamp}.db.dump`);
    outDir = path.dirname(outPath);
  } else {
    outDir = requireBackupPath("backup:db");
    outPath = path.join(outDir, `pipetree-${timestamp}.db.dump`);
    isInRetentionSeries = true;
  }

  const lock = await acquireFileLock(LOCK_PATH, "backup/restore");
  try {
    if (!(await pgDumpAvailable())) {
      throw new Error(
        "pg_dump not found. Install the postgresql client tools: sudo dnf install postgresql",
      );
    }
    const versions = await pgVersions();
    const versionCheck = checkClientNewerOrEqual(versions);
    if (!versionCheck.ok) {
      throw new Error(versionCheck.reason);
    }
    process.stderr.write(`pg_dump ${versions.client} ↔ server ${versions.server} — OK\n`);

    await fs.mkdir(outDir, { recursive: true });

    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL not set in environment.");

    // Pre-flight disk space check — DB dumps are small but the abort-
    // before-pg_dump error message is far clearer than a half-written
    // file on a full volume.
    const dbSizeRows = await prisma.$queryRaw<
      { size: bigint }[]
    >`SELECT pg_database_size(current_database())::bigint AS size`;
    const dbBytes = Number(dbSizeRows[0]?.size ?? 0);
    const estBytes = Math.ceil(dbBytes * 1.2);
    const stats = statfsSync(outDir);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    if (freeBytes < estBytes) {
      throw new Error(
        `Insufficient disk space at ${outDir}: ${formatBytes(freeBytes)} free, ` +
          `~${formatBytes(estBytes)} needed (DB ${formatBytes(dbBytes)}, +20% margin). ` +
          `Free up space or pass a positional absolute path to a different volume.`,
      );
    }

    process.stderr.write(`Dumping database…\n`);
    await pgDump({ databaseUrl, outPath });

    const migRows = await prisma.$queryRaw<
      { migration_name: string }[]
    >`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1`;
    const schemaRevision = migRows[0]?.migration_name ?? "(none applied)";

    const finalStats = await fs.stat(outPath);
    process.stderr.write(`\n✓ Wrote ${outPath}\n`);
    process.stderr.write(`  Size:   ${formatBytes(finalStats.size)}\n`);
    process.stderr.write(`  Schema: ${schemaRevision}\n`);

    if (isInRetentionSeries) {
      await pruneRetentionSeries(outDir, FILENAME_PATTERN);
    }
    return outPath;
  } finally {
    await lock.release();
  }
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KiB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MiB`;
  return `${(n / 1024 ** 3).toFixed(2)} GiB`;
}
