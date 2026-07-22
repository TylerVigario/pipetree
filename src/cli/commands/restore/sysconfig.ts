import { spawnSync } from "node:child_process";
import fs from "fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type { Command } from "commander";
import { text } from "../../shared/prompts";
import { resolveRestoreSource } from "../../shared/backup-targets";
import { requireRpmInvocation } from "../../shared/runtime-mode";

/**
 * `pipetree restore:sysconfig [path]` — copy a previously-captured
 * sysconfig snapshot (from `pipetree backup:sysconfig`) over the live
 * `/etc/sysconfig/pipetree`. Companion to `backup:sysconfig` in the
 * three-section model.
 *
 * Source resolution:
 *   - No path: pick from the $BACKUP_PATH series (newest-first), or
 *     `--latest` for the most recent. Non-TTY + no path errors.
 *   - Absolute paths used as-is.
 *   - Relative paths resolve against $BACKUP_PATH.
 *
 * Post-write the file matches `pipetree setup`'s canonical 0640
 * root:pipetree — service-secrets pattern (mirrors
 * /etc/shadow:root:shadow). The service uid reads via group
 * membership; restoring at 0600 root:root would re-break the same
 * failure mode the setup-side fix originally addressed.
 *
 * Does NOT restart the service — operator runs
 * `sudo systemctl restart pipetree` afterward, or accepts that
 * already-running instances continue with their pre-restore env
 * (systemd loads EnvironmentFile= at exec, not at every read).
 *
 * Typed-filename confirm — no bypass flag. Sysconfig restore replaces
 * the live secrets file in-place; deliberate-enough confirmation
 * keeps the destructive boundary explicit.
 */

const SYSCONFIG_PATH = "/etc/sysconfig/pipetree";

export function register(program: Command): void {
  program
    .command("restore:sysconfig [path]")
    .description(
      "Restore /etc/sysconfig/pipetree from a previously-captured snapshot (RPM only). " +
        "With no path, pick from $BACKUP_PATH (or --latest). Relative paths resolve against " +
        "$BACKUP_PATH; absolute paths are used as-is.",
    )
    .option(
      "--latest",
      "Skip the picker and restore the most recent sysconfig snapshot in $BACKUP_PATH.",
    )
    .action(async (sourcePath: string | undefined, opts: { latest?: boolean }) => {
      requireRpmInvocation();
      await runRestoreSysconfig(sourcePath, opts.latest === true);
    });
}

async function runRestoreSysconfig(sourcePath: string | undefined, latest: boolean): Promise<void> {
  const resolved = await resolveRestoreSource({
    backupPath: sourcePath,
    latest,
    command: "restore:sysconfig",
    match: (n) => n.startsWith("pipetree-sysconfig-") && n.endsWith(".env"),
    noun: "snapshot",
  });
  if (!existsSync(resolved)) {
    throw new Error(`sysconfig snapshot not found: ${resolved}`);
  }
  const filename = path.basename(resolved);

  process.stderr.write(`\nRestore plan:\n`);
  process.stderr.write(`  Source: ${resolved}\n`);
  process.stderr.write(`  Dest:   ${SYSCONFIG_PATH}\n`);
  process.stderr.write(`  Mode:   0640 root:pipetree\n`);
  process.stderr.write(`\nThis will OVERWRITE ${SYSCONFIG_PATH}.\n\n`);

  // Typed-filename confirm — no bypass flag (parity with restore:db
  // and restore:data; see project memory pipetree-backup-sync-redesign).
  await text(`Type the snapshot filename to confirm`, {
    validate: (v) => (v === filename ? null : `Doesn't match "${filename}". Try again or Ctrl+C.`),
  });

  // Writing to /etc/sysconfig/pipetree requires root. Translate the
  // raw EACCES/EPERM into the same "Run with sudo" directive the
  // setup command emits.
  try {
    await fs.copyFile(resolved, SYSCONFIG_PATH);
    await fs.chmod(SYSCONFIG_PATH, 0o640);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EACCES" || code === "EPERM") {
      process.stderr.write(`✗ Permission denied writing to ${SYSCONFIG_PATH}. Run with sudo.\n`);
      process.exit(1);
    }
    throw err;
  }
  const chown = spawnSync("chown", ["root:pipetree", SYSCONFIG_PATH]);
  if (chown.status !== 0) {
    const stderr = chown.stderr?.toString().trim();
    process.stderr.write(
      `  Note: chown root:pipetree ${SYSCONFIG_PATH} failed${stderr ? ` (${stderr})` : ""} — ` +
        `the service user won't be able to read this file via group membership. ` +
        `Fix: \`sudo chown root:pipetree ${SYSCONFIG_PATH}\`.\n`,
    );
  }

  process.stderr.write(`\n✓ Restored ${SYSCONFIG_PATH}\n`);
  process.stderr.write(
    `  Apply with: sudo systemctl restart pipetree.service\n` +
      `  (Already-running instances keep their pre-restore env until restarted.)\n`,
  );
}
