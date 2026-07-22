import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import fs from "fs/promises";
import path from "node:path";
import os from "node:os";
import type { Command } from "commander";
import { acquireFileLock } from "../../shared/flock";
import { text } from "../../shared/prompts";
import { resolveRestoreSource } from "../../shared/backup-targets";
import { isRpmInvocation } from "../../shared/runtime-mode";
import { tarAvailable } from "../../shared/tar";

/**
 * `pipetree restore:data [path]` — destructive wipe + extract of
 * `$STORAGE_PATH` from a `.data.tar.gz` artifact produced by
 * `pipetree backup:data`. One of three section-scoped restore
 * commands.
 *
 * Source resolution:
 *   - No path: pick from the $BACKUP_PATH series (newest-first), or
 *     `--latest` for the most recent. Non-TTY + no path errors.
 *   - Absolute paths used as-is.
 *   - Relative paths resolve against $BACKUP_PATH.
 *
 * Steps:
 *   1. tar availability check.
 *   2. Safe-path guard on $STORAGE_PATH — refuse to wipe system
 *      paths even if env is misconfigured (a STORAGE_PATH of `/`
 *      or `/var/lib` would otherwise be catastrophic on `fs.rm`).
 *   3. Print the restore plan + the destructive boundary.
 *   4. Typed-filename confirm.
 *   5. `fs.rm` $STORAGE_PATH recursively, re-mkdir.
 *   6. `tar -xzf` directly into $STORAGE_PATH.
 *
 * Does NOT touch DB or sysconfig.
 */

const LOCK_PATH = isRpmInvocation()
  ? "/run/pipetree/backup.lock"
  : path.join(os.tmpdir(), "pipetree-backup.lock");

/**
 * Paths the command refuses to wipe even if STORAGE_PATH is
 * misconfigured to one of them. fs.rm(..., recursive: true, force:
 * true) on `/` or `/var/lib` would be catastrophic; the storage
 * subdir is meant to live INSIDE one of these, not BE one of them.
 */
const DANGEROUS_STORAGE_PATHS = new Set([
  "/",
  "/bin",
  "/boot",
  "/dev",
  "/etc",
  "/home",
  "/lib",
  "/lib64",
  "/mnt",
  "/opt",
  "/proc",
  "/root",
  "/run",
  "/sbin",
  "/srv",
  "/sys",
  "/tmp",
  "/usr",
  "/var",
  "/var/cache",
  "/var/lib",
  "/var/lib/pipetree",
  "/var/log",
  "/var/run",
]);

function assertSafeStoragePath(p: string): void {
  const resolved = path.resolve(p);
  if (!resolved || resolved === "/") {
    throw new Error(`STORAGE_PATH=${p} resolves to root filesystem — refusing to wipe.`);
  }
  if (DANGEROUS_STORAGE_PATHS.has(resolved)) {
    throw new Error(
      `STORAGE_PATH=${p} resolves to system path ${resolved} — refusing to wipe. ` +
        `Storage should live in a dedicated subdir (default: /var/lib/pipetree/storage).`,
    );
  }
}

export function register(program: Command): void {
  program
    .command("restore:data [backup-path]")
    .description(
      "Restore $STORAGE_PATH from a .data.tar.gz file (DESTRUCTIVE — wipes the storage tree). " +
        "With no path, pick from $BACKUP_PATH (or --latest). Relative paths resolve against " +
        "$BACKUP_PATH; absolute paths are used as-is.",
    )
    .option("--latest", "Skip the picker and restore the most recent .data.tar.gz in $BACKUP_PATH.")
    .action(async (backupPath: string | undefined, opts: { latest?: boolean }) => {
      await runRestoreData(backupPath, opts.latest === true);
    });
}

async function runRestoreData(backupPath: string | undefined, latest: boolean): Promise<void> {
  const resolved = await resolveRestoreSource({
    backupPath,
    latest,
    command: "restore:data",
    match: (n) => n.endsWith(".data.tar.gz"),
    noun: "backup",
  });
  if (!existsSync(resolved)) {
    throw new Error(`Backup file not found: ${resolved}`);
  }
  const filename = path.basename(resolved);

  const storagePath = process.env.STORAGE_PATH;
  if (!storagePath) {
    throw new Error("STORAGE_PATH not set in environment.");
  }
  assertSafeStoragePath(storagePath);

  const lock = await acquireFileLock(LOCK_PATH, "backup/restore");
  try {
    if (!(await tarAvailable())) {
      throw new Error("tar not found. Install: sudo dnf install tar");
    }

    process.stderr.write(`\nRestore plan:\n`);
    process.stderr.write(`  Source: ${resolved}\n`);
    process.stderr.write(`  Dest:   ${storagePath}\n`);
    process.stderr.write(`\nThis will wipe-and-replace ${storagePath}.\n\n`);

    // Typed-filename confirm — no bypass flag.
    await text(`Type the backup filename to confirm`, {
      validate: (v) =>
        v === filename ? null : `Doesn't match "${filename}". Try again or Ctrl+C.`,
    });

    process.stderr.write(`Restoring storage path ${storagePath}…\n`);
    await fs.rm(storagePath, { recursive: true, force: true });
    await fs.mkdir(storagePath, { recursive: true });
    await runTar(["-xzf", resolved, "-C", storagePath]);

    process.stderr.write(`\n✓ Storage restored from ${filename}\n`);
  } finally {
    await lock.release();
  }
}

function runTar(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn("tar", args, { stdio: "inherit" });
    proc.on("error", reject);
    proc.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`tar exited ${code}`));
    });
  });
}
