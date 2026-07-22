import fs from "fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { requireBackupPath } from "../../shared/backup-path";
import { resolveBackupFilePath } from "../../shared/backup-targets";
import { pruneRetentionSeries } from "../../shared/retention";
import { requireRpmInvocation } from "../../shared/runtime-mode";

/**
 * `pipetree backup:sysconfig [path]` — snapshot the operator's
 * `/etc/sysconfig/pipetree` to a timestamped file. Third leaf of the
 * three-section model alongside `backup:db` and `backup:data`.
 *
 * Cadence is operator-driven: sysconfig only changes on intentional
 * secret rotation, so the snapshot is paired with that event ("snap
 * before edit"), not scheduled. The RPM ships no timer for this.
 *
 * Output filename (when using $BACKUP_PATH fallback):
 *
 *   pipetree-sysconfig-<ISO-timestamp>.env
 *
 * Retention: prune to $BACKUP_KEEP_LAST after each write. Pattern is
 * independent from the `backup:db` / `backup:data` series — each
 * section has its own retention bucket sharing the same default
 * count.
 *
 * The backup file is written 0600 owned by the invoking user. In
 * practice that's root, since the source `/etc/sysconfig/pipetree` is
 * 0640 root:pipetree and only root or a member of the pipetree group
 * can read it — typical operator usage is `sudo pipetree
 * backup:sysconfig` so the artifact ends up root-owned. The CLI
 * enforces the mode (`fs.chmod 0o600`) but doesn't chown — there's
 * no need to, because the read-side gate already constrains the
 * invoker. `restore:sysconfig` re-applies 0640 + chown root:pipetree
 * when pushing a snapshot back.
 *
 * RPM-only: sysconfig is the operator's secrets file at a fixed
 * absolute path that doesn't exist on a dev host.
 */

const SYSCONFIG_PATH = "/etc/sysconfig/pipetree";

export function register(program: Command): void {
  program
    .command("backup:sysconfig [path]")
    .description(
      "Copy /etc/sysconfig/pipetree to a timestamped backup file (RPM only). " +
        "Positional path is absolute (one-off); without it, falls back to $BACKUP_PATH.",
    )
    .action(async (pathArg: string | undefined) => {
      requireRpmInvocation();
      await runBackupSysconfig({ path: pathArg });
    });
}

interface BackupSysconfigOpts {
  path?: string;
}

export async function runBackupSysconfig(opts: BackupSysconfigOpts = {}): Promise<string> {
  if (!existsSync(SYSCONFIG_PATH)) {
    throw new Error(`sysconfig file not found at ${SYSCONFIG_PATH}. Nothing to back up.`);
  }

  if (opts.path && !path.isAbsolute(opts.path)) {
    process.stderr.write(
      `✗ backup:sysconfig <path> must be an absolute path (got "${opts.path}"). Relative paths depend on the process cwd; pass an absolute path like /tmp/pipetree-sysconfig.env instead.\n`,
    );
    process.exit(1);
  }
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-").replace(/Z$/, "");
  const defaultFilename = `pipetree-sysconfig-${timestamp}.env`;
  let outPath: string;
  let isInRetentionSeries = false;
  if (opts.path) {
    // A directory (or trailing-slash) target auto-names inside it; a
    // file path is used as-is.
    outPath = resolveBackupFilePath(opts.path, defaultFilename);
  } else {
    outPath = path.join(requireBackupPath("backup:sysconfig"), defaultFilename);
    isInRetentionSeries = true;
  }

  await fs.mkdir(path.dirname(outPath), { recursive: true });

  try {
    await fs.copyFile(SYSCONFIG_PATH, outPath);
    await fs.chmod(outPath, 0o600);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EPERM") {
      process.stderr.write(
        `✗ Permission denied. ${SYSCONFIG_PATH} is root:pipetree 0640 — run with sudo.\n`,
      );
      process.exit(1);
    }
    throw err;
  }

  const stat = await fs.stat(outPath);
  process.stderr.write(`✓ Wrote ${outPath}\n`);
  process.stderr.write(`  Size: ${stat.size} bytes\n`);

  if (isInRetentionSeries) {
    await pruneRetentionSeries(
      path.dirname(outPath),
      /^pipetree-sysconfig-\d{4}-\d{2}-\d{2}T[\d-]+Z?\.env$/,
    );
  }
  return outPath;
}
