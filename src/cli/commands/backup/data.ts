import { spawn } from "node:child_process";
import { existsSync, statfsSync } from "node:fs";
import fs from "fs/promises";
import path from "node:path";
import os from "node:os";
import type { Command } from "commander";
import { acquireFileLock } from "../../shared/flock";
import { requireBackupPath } from "../../shared/backup-path";
import { resolveBackupFilePath } from "../../shared/backup-targets";
import { pruneRetentionSeries } from "../../shared/retention";
import { isRpmInvocation } from "../../shared/runtime-mode";
import { tarAvailable } from "../../shared/tar";

/**
 * `pipetree backup:data [path]` — tar.gz the configured $STORAGE_PATH
 * to a single .data.tar.gz file. Sibling to `backup:db` and
 * `backup:sysconfig` in the three-section model.
 *
 * Atomic write upstream (the entry photo path drops files into
 * storage with rename-into-place) means no half-files land in the
 * archive even under live load; flock against the shared backup lock
 * additionally serializes against in-flight `backup:db` and any
 * `restore:*` mutation.
 *
 * Destination resolves from positional path or $BACKUP_PATH:
 *   - `pipetree backup:data` → $BACKUP_PATH/pipetree-<ISO>.data.tar.gz
 *     (retention prune to $BACKUP_KEEP_LAST).
 *   - `pipetree backup:data /abs/path/file.data.tar.gz` → one-off,
 *     no retention.
 *
 * Cadence: operator concern. Storage is mostly write-once (photo
 * uploads land once and rarely change), so a daily full-tarball is
 * overkill on filesystems with their own snapshot capability (ZFS,
 * btrfs). pipetree provides the CLI; the operator decides if/when to
 * schedule.
 */

const LOCK_PATH = isRpmInvocation()
  ? "/run/pipetree/backup.lock"
  : path.join(os.tmpdir(), "pipetree-backup.lock");

const FILENAME_PATTERN = /^pipetree-\d{4}-\d{2}-\d{2}T[\d-]+Z?\.data\.tar\.gz$/;

export function register(program: Command): void {
  program
    .command("backup:data [path]")
    .description(
      "Archive $STORAGE_PATH to a .data.tar.gz file. Positional path is absolute (one-off); " +
        "without it, falls back to $BACKUP_PATH/pipetree-<ISO>.data.tar.gz.",
    )
    .action(async (pathArg: string | undefined) => {
      await runBackupData({ path: pathArg });
    });
}

interface RunBackupDataOpts {
  path?: string;
}

export async function runBackupData(opts: RunBackupDataOpts): Promise<string> {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").replace(/Z$/, "");
  let outDir: string;
  let outPath: string;
  let isInRetentionSeries = false;
  if (opts.path) {
    if (!path.isAbsolute(opts.path)) {
      process.stderr.write(
        `✗ backup:data <path> must be an absolute path (got "${opts.path}"). Relative paths depend on the process cwd; pass an absolute path like /tmp/foo.data.tar.gz instead.\n`,
      );
      process.exit(1);
    }
    // A directory (or trailing-slash) target auto-names inside it; a
    // file path is used as-is. No retention prune either way — that's
    // scoped to the canonical $BACKUP_PATH series (the no-arg branch).
    outPath = resolveBackupFilePath(opts.path, `pipetree-${timestamp}.data.tar.gz`);
    outDir = path.dirname(outPath);
  } else {
    outDir = requireBackupPath("backup:data");
    outPath = path.join(outDir, `pipetree-${timestamp}.data.tar.gz`);
    isInRetentionSeries = true;
  }

  const storagePath = process.env.STORAGE_PATH;
  if (!storagePath) {
    throw new Error("STORAGE_PATH not set in environment.");
  }
  if (!existsSync(storagePath)) {
    throw new Error(`STORAGE_PATH=${storagePath} does not exist. Nothing to archive.`);
  }

  const lock = await acquireFileLock(LOCK_PATH, "backup/restore");
  try {
    if (!(await tarAvailable())) {
      throw new Error("tar not found. Install: sudo dnf install tar");
    }

    await fs.mkdir(outDir, { recursive: true });

    const storageBytes = await dirSize(storagePath);
    const estBytes = Math.ceil(storageBytes * 1.2);
    const stats = statfsSync(outDir);
    const freeBytes = Number(stats.bavail) * Number(stats.bsize);
    if (freeBytes < estBytes) {
      throw new Error(
        `Insufficient disk space at ${outDir}: ${formatBytes(freeBytes)} free, ` +
          `~${formatBytes(estBytes)} needed (storage ${formatBytes(storageBytes)}, +20% margin). ` +
          `Free up space or pass a positional absolute path to a different volume.`,
      );
    }

    process.stderr.write(`Archiving storage path ${storagePath}…\n`);
    await runTar(["-czf", outPath, "-C", storagePath, "."]);

    const finalStats = await fs.stat(outPath);
    process.stderr.write(`\n✓ Wrote ${outPath}\n`);
    process.stderr.write(`  Size: ${formatBytes(finalStats.size)}\n`);

    if (isInRetentionSeries) {
      await pruneRetentionSeries(outDir, FILENAME_PATTERN);
    }
    return outPath;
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

async function dirSize(p: string): Promise<number> {
  if (!existsSync(p)) return 0;
  let total = 0;
  for (const entry of await fs.readdir(p, { withFileTypes: true })) {
    const sub = path.join(p, entry.name);
    if (entry.isDirectory()) total += await dirSize(sub);
    else if (entry.isFile()) {
      const stat = await fs.stat(sub);
      total += stat.size;
    }
  }
  return total;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KiB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MiB`;
  return `${(n / 1024 ** 3).toFixed(2)} GiB`;
}
