/**
 * Backup retention prune — keep the newest N timestamped backups
 * in a series, unlink older.
 *
 * Used by `pipetree backup` (series: `pipetree-<ISO>.tar.gz`) and
 * `pipetree sysconfig:backup` (series: `pipetree-sysconfig-<ISO>.env`).
 * Each caller passes a full-filename regex anchored at both ends —
 * the prefix-only patterns the original version used were too
 * permissive (a file like `pipetree-2026-...-evil.txt` would have
 * matched both the prefix-test AND a separate unanchored
 * timestamp-test). Anchoring to the canonical filename shape end-
 * to-end keeps the candidate set tight: operator-typed one-off
 * paths, the constant-name `pre-sync.tar.gz` from the systemd
 * orchestration, anything in the `preserve/` subdir, and any
 * operator-renamed artifacts are safely outside the prune.
 *
 * Count is operator-configurable via the `BACKUP_KEEP_LAST` env
 * var. Default 7. Setting it to 0 disables retention entirely
 * (operator owns retention via their own policy — typical when
 * pointing $BACKUP_PATH at a ZFS dataset with its own snapshot
 * lifecycle, or when the operator runs their own cron-driven
 * `tmpfiles.d` aging).
 */

import fs from "node:fs/promises";
import path from "node:path";

export const DEFAULT_KEEP_LAST = 7;

/** Parse a candidate `BACKUP_KEEP_LAST` value (the env-var contents).
 *  Strict integer-only parse — `"7junk"` falls back to the default
 *  instead of silently truncating to 7 like `parseInt` would. Negative
 *  values also fall back. 0 is honored verbatim (disables prune).
 *  Exported for direct testing without needing to mutate process.env. */
export function parseKeepLast(raw: string | undefined): number {
  const trimmed = raw?.trim();
  if (trimmed === undefined || trimmed === "") return DEFAULT_KEEP_LAST;
  if (!/^\d+$/.test(trimmed)) return DEFAULT_KEEP_LAST;
  const n = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(n)) return DEFAULT_KEEP_LAST;
  return n;
}

/** Read the current BACKUP_KEEP_LAST setting from process.env. */
function getKeepLast(): number {
  return parseKeepLast(process.env.BACKUP_KEEP_LAST);
}

/** Pure-function form of the prune logic — pick the files to drop
 *  given a candidate list. No filesystem access; exported so the
 *  retention-pattern + keep-last math is unit-testable without
 *  mocking fs. The caller hands in the directory listing and gets
 *  back the subset to unlink. Sort is by filename — ISO-8601
 *  timestamps in the canonical pattern sort lexicographically
 *  chronological. */
export function pickDropSet(
  entries: readonly string[],
  filenamePattern: RegExp,
  keepLast: number,
): readonly string[] {
  if (keepLast === 0) return [];
  const candidates = entries.filter((name) => filenamePattern.test(name)).sort();
  if (candidates.length <= keepLast) return [];
  return candidates.slice(0, candidates.length - keepLast);
}

/** Prune the timestamped series matching `filenamePattern` in `dir`,
 *  keeping the newest `BACKUP_KEEP_LAST` (default 7).
 *
 *  The pattern MUST be anchored (^…$) to the full canonical filename
 *  shape — see the module docstring for why. Callers pass e.g.
 *  `/^pipetree-\d{4}-\d{2}-\d{2}T[\d-]+Z?\.tar\.gz$/`.
 *
 *  Returns silently if `BACKUP_KEEP_LAST=0` (operator disabled
 *  retention) or if the dir is unreadable. */
export async function pruneRetentionSeries(dir: string, filenamePattern: RegExp): Promise<void> {
  const keepLast = getKeepLast();
  if (keepLast === 0) return;

  let entries: string[];
  try {
    entries = await fs.readdir(dir);
  } catch {
    return; // dir gone or unreadable — nothing to prune
  }

  const drop = pickDropSet(entries, filenamePattern, keepLast);
  for (const name of drop) {
    const full = path.join(dir, name);
    try {
      await fs.unlink(full);
      process.stderr.write(`  Pruned old backup: ${full}\n`);
    } catch (err) {
      process.stderr.write(
        `  Warning: couldn't prune ${full}: ${err instanceof Error ? err.message : String(err)}\n`,
      );
    }
  }
}
