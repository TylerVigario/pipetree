/**
 * Shared selection helpers for the backup:* / restore:* commands.
 *
 * Backups auto-name; restores let you pick. Neither should make the
 * operator hand-type an ISO-timestamped filename:
 *   - `resolveBackupFilePath` lets a backup target a *directory* and
 *     auto-name inside it (not just $BACKUP_PATH or a full file path).
 *   - `listBackups` + `resolveRestoreSource` give a no-arg restore an
 *     interactive picker (or `--latest`) over the $BACKUP_PATH series.
 *
 * The typed-filename confirm in each restore command is unchanged —
 * selection gets easier, the destructive-wipe gate stays deliberate.
 */

import fs from "node:fs";
import path from "node:path";
import { select } from "./prompts";
import { requireBackupPath, type BackupPathCommand } from "./backup-path";

/**
 * Resolve an explicit (absolute) backup positional to a final file
 * path. If it points at a directory — an existing dir, or a trailing
 * separator — auto-name `defaultFilename` inside it; otherwise use it
 * as the file path verbatim. Lets `backup:db /some/dir/` drop an
 * auto-named dump into that dir without the operator naming the file.
 */
export function resolveBackupFilePath(absPath: string, defaultFilename: string): string {
  const looksLikeDir =
    absPath.endsWith(path.sep) || (fs.existsSync(absPath) && fs.statSync(absPath).isDirectory());
  return looksLikeDir ? path.join(absPath, defaultFilename) : absPath;
}

export interface BackupListEntry {
  name: string;
  path: string;
  size: number;
  mtimeMs: number;
}

/** Backup files in `dir` matching `match`, newest-first by mtime.
 *  Returns [] if `dir` is unreadable. */
export async function listBackups(
  dir: string,
  match: (name: string) => boolean,
): Promise<BackupListEntry[]> {
  let names: string[];
  try {
    names = await fs.promises.readdir(dir);
  } catch {
    return [];
  }
  const out: BackupListEntry[] = [];
  for (const name of names) {
    if (!match(name)) continue;
    const full = path.join(dir, name);
    try {
      const st = await fs.promises.stat(full);
      if (st.isFile()) out.push({ name, path: full, size: st.size, mtimeMs: st.mtimeMs });
    } catch {
      // Unreadable entry — skip it rather than abort the whole listing.
    }
  }
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out;
}

/**
 * Resolve the source file for a restore. An explicit path is used as
 * given (absolute) or under $BACKUP_PATH (relative). With no path we
 * pick from the $BACKUP_PATH series: `--latest` takes the newest, a
 * TTY gets the interactive picker, and a non-TTY errors with a
 * directive (so scripts fail loud instead of hanging on a prompt).
 */
export async function resolveRestoreSource(opts: {
  backupPath: string | undefined;
  latest: boolean;
  command: BackupPathCommand;
  match: (name: string) => boolean;
  noun: string;
}): Promise<string> {
  const { backupPath, latest, command, match, noun } = opts;
  if (backupPath) {
    return path.isAbsolute(backupPath)
      ? backupPath
      : path.join(requireBackupPath(command), backupPath);
  }
  const dir = requireBackupPath(command);
  const entries = await listBackups(dir, match);
  if (entries.length === 0) {
    throw new Error(
      `No ${noun}s found in ${dir}. Pass an explicit path to restore from elsewhere.`,
    );
  }
  if (latest) return entries[0].path;
  if (!process.stdin.isTTY) {
    throw new Error(
      `No path given and stdin isn't a TTY. Pass a path, or --latest to restore the most recent ${noun}.`,
    );
  }
  return select(
    `Select a ${noun} to restore from ${dir}`,
    entries.map((e) => ({
      value: e.path,
      label: `${e.name}  (${formatBytes(e.size)}, ${new Date(e.mtimeMs)
        .toISOString()
        .slice(0, 19)
        .replace("T", " ")} UTC)`,
    })),
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KiB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MiB`;
  return `${(n / 1024 ** 3).toFixed(2)} GiB`;
}
