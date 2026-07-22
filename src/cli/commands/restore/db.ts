import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import type { Command } from "commander";
import prisma from "@/lib/db";
import { acquireFileLock } from "../../shared/flock";
import { text } from "../../shared/prompts";
import { resolveRestoreSource } from "../../shared/backup-targets";
import { isRpmInvocation } from "../../shared/runtime-mode";
import {
  checkClientNewerOrEqual,
  pgDumpAvailable,
  pgRestore,
  pgRestoreAvailable,
  pgVersions,
} from "../../shared/postgres-tools";

/**
 * `pipetree restore:db [path]` — destructive `pg_restore --clean` of
 * a `.db.dump` artifact produced by `pipetree backup:db` (or the RPM
 * %pre scriptlet). One of three section-scoped restore commands.
 *
 * Source resolution:
 *   - No path: pick from the $BACKUP_PATH series (newest-first), or
 *     `--latest` for the most recent without the picker. A non-TTY
 *     with no path errors rather than hanging on the prompt.
 *   - Absolute paths used as-is.
 *   - Relative paths resolve against $BACKUP_PATH — the convenience
 *     shortcut so `pipetree restore:db pipetree-2026-05-26T...db.dump`
 *     Just Works when BACKUP_PATH is configured. Relative + unset
 *     BACKUP_PATH hard-errors via the shared directive.
 *
 * Steps:
 *   1. pg_restore availability + client major >= server major.
 *   2. Print the restore plan + the destructive boundary.
 *   3. Typed-filename confirm — no bypass flag. Restore is the most
 *      destructive operation in the CLI; type-the-filename is the
 *      deliberate-enough confirmation pattern.
 *   4. pg_restore --clean --if-exists against $DATABASE_URL.
 *
 * Does NOT touch storage or sysconfig. Restoring those is `restore:data`
 * and `restore:sysconfig`.
 *
 * Does NOT stop pipetree.service. Operator stops the service before
 * (or accepts the live service writing into the restored DB mid-
 * stream, which corrupts the restore). Typical pattern:
 *
 *   sudo systemctl stop pipetree
 *   sudo pipetree restore:db <path>
 *   sudo systemctl start pipetree
 *
 * For rollback after a failed upgrade (paired DB + code restore):
 *
 *   sudo pipetree restore:db /var/backups/pipetree/pipetree-<old-ver>-<ts>.db.dump
 *   sudo dnf downgrade pipetree-<old-ver>
 */

const LOCK_PATH = isRpmInvocation()
  ? "/run/pipetree/backup.lock"
  : path.join(os.tmpdir(), "pipetree-backup.lock");

export function register(program: Command): void {
  program
    .command("restore:db [backup-path]")
    .description(
      "Restore the database from a .db.dump file (DESTRUCTIVE — pg_restore --clean wipes the DB). " +
        "With no path, pick from $BACKUP_PATH (or --latest). Relative paths resolve against " +
        "$BACKUP_PATH; absolute paths are used as-is.",
    )
    .option("--latest", "Skip the picker and restore the most recent .db.dump in $BACKUP_PATH.")
    .action(async (backupPath: string | undefined, opts: { latest?: boolean }) => {
      try {
        await runRestoreDb(backupPath, opts.latest === true);
      } finally {
        await prisma.$disconnect();
      }
    });
}

async function runRestoreDb(backupPath: string | undefined, latest: boolean): Promise<void> {
  const resolved = await resolveRestoreSource({
    backupPath,
    latest,
    command: "restore:db",
    match: (n) => n.endsWith(".db.dump"),
    noun: "backup",
  });
  if (!existsSync(resolved)) {
    throw new Error(`Backup file not found: ${resolved}`);
  }
  const filename = path.basename(resolved);

  const lock = await acquireFileLock(LOCK_PATH, "backup/restore");
  try {
    if (!(await pgRestoreAvailable())) {
      throw new Error(
        "pg_restore not found. Install the postgresql client tools: sudo dnf install postgresql",
      );
    }
    // pgVersions() shells out to `pg_dump --version` for the client
    // major-version check. pg_restore ships in the same RPM as
    // pg_dump, but a stripped install could leave one without the
    // other — check explicitly so the operator gets the same install
    // hint instead of a confusing "could not parse versions" error.
    if (!(await pgDumpAvailable())) {
      throw new Error(
        "pg_dump not found (used for the client major-version check). " +
          "Install the postgresql client tools: sudo dnf install postgresql",
      );
    }
    const versions = await pgVersions();
    const versionCheck = checkClientNewerOrEqual(versions);
    if (!versionCheck.ok) {
      throw new Error(versionCheck.reason);
    }

    process.stderr.write(`\nRestore plan:\n`);
    process.stderr.write(`  Source:   ${resolved}\n`);
    process.stderr.write(`  Action:   pg_restore --clean --if-exists\n`);
    process.stderr.write(`\nThis will wipe-and-replace the database.\n`);
    if (isRpmInvocation()) {
      process.stderr.write(
        `\nNote: pipetree.service is NOT stopped automatically. Stop it manually before\n` +
          `      restoring to avoid the live service writing into the wiped DB:\n` +
          `      sudo systemctl stop pipetree && sudo pipetree restore:db … && sudo systemctl start pipetree\n`,
      );
    }
    process.stderr.write(`\n`);

    // Typed-filename confirm — no bypass flag. Restore is the single
    // most destructive operation in the CLI; the type-the-filename
    // pattern is the deliberate-enough confirmation.
    await text(`Type the backup filename to confirm`, {
      validate: (v) =>
        v === filename ? null : `Doesn't match "${filename}". Try again or Ctrl+C.`,
    });

    const databaseUrl = process.env.DATABASE_URL;
    if (!databaseUrl) throw new Error("DATABASE_URL not set in environment.");

    process.stderr.write(`Restoring database…\n`);
    await pgRestore({ databaseUrl, inPath: resolved });

    process.stderr.write(`\n✓ Database restored from ${filename}\n`);
  } finally {
    await lock.release();
  }
}
