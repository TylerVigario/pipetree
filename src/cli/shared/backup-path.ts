/**
 * BACKUP_PATH discriminator + directive helper.
 *
 * This module is platform-agnostic and just reads
 * `process.env.BACKUP_PATH`. Where the env var comes from is a
 * packaging concern: the Fedora RPM ships
 * `BACKUP_PATH=/var/backups/pipetree` in `packaging/default.env`
 * (loaded by systemd's `EnvironmentFile=` before exec); the dev
 * source tree's `.env.example` documents the var but doesn't ship
 * a value. So in normal RPM operation BACKUP_PATH is always set;
 * the unset case is reachable only from dev paths or an explicit
 * operator override that cleared the value.
 *
 * Six commands call into this helper:
 *   - `pipetree backup:db`           (when no positional path is given)
 *   - `pipetree backup:data`         (same)
 *   - `pipetree backup:sysconfig`    (same)
 *   - `pipetree restore:db <path>`   (when the path arg is relative)
 *   - `pipetree restore:data <path>` (same)
 *   - `pipetree restore:sysconfig <path>` (same)
 *
 * Two failure modes both fire the directive + exit:
 *   - Unset / empty BACKUP_PATH
 *   - Non-absolute BACKUP_PATH (would silently depend on cwd —
 *     same hazard `validateStoragePath` catches for STORAGE_PATH)
 *
 * Directive wording is uniform across callers; each command's
 * one-off escape hatch (positional absolute path) is documented
 * generically. Operators picking up the message in either context
 * know they can either fix the env or pass a path.
 */

import path from "node:path";
import { isRpmInvocation } from "./runtime-mode";

/** Names of CLI commands that may call into this helper. Closed set —
 *  add a new one only when a new BACKUP_PATH-consuming command lands.
 *  The union keeps typos from silently shipping into the directive
 *  text the operator sees. */
export type BackupPathCommand =
  | "backup:db"
  | "backup:data"
  | "backup:sysconfig"
  | "restore:db"
  | "restore:data"
  | "restore:sysconfig";

/** Return the configured BACKUP_PATH (trimmed) or hard-exit with
 *  the operator-facing directive. Rejects both "unset" and
 *  "non-absolute" — the latter would silently depend on cwd, which
 *  is exactly the footgun `validateStoragePath` already guards
 *  against for STORAGE_PATH. */
export function requireBackupPath(command: BackupPathCommand): string {
  const raw = process.env.BACKUP_PATH;
  const value = raw?.trim();
  if (!value) {
    emitDirective(command, "unset");
    process.exit(1);
  }
  if (!path.isAbsolute(value)) {
    emitDirective(command, "relative", value);
    process.exit(1);
  }
  return value;
}

function emitDirective(
  command: BackupPathCommand,
  kind: "unset" | "relative",
  current?: string,
): void {
  const sysconfig = isRpmInvocation() ? "/etc/sysconfig/pipetree" : ".env";
  const problem =
    kind === "unset"
      ? `BACKUP_PATH is unset.`
      : `BACKUP_PATH is "${current}" (relative). Relative paths depend on the process cwd and lead to backups landing in unexpected places under systemd / cron.`;
  process.stderr.write(
    `✗ pipetree ${command} needs BACKUP_PATH set in the environment.\n` +
      `  ${problem}\n` +
      `  Configure BACKUP_PATH=<absolute path> in ${sysconfig}.\n` +
      `  The canonical FHS-suggested value is /var/backups/pipetree, but pick anywhere pipetree-writable.\n` +
      `  For a one-off operation, pass an absolute path argument to bypass.\n`,
  );
}
