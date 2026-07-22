/**
 * Periodic sweep for orphaned file blobs + reaped discarded drafts.
 *
 * Two phases run sequentially in one invocation:
 *
 * 1. **Reap stale DraftEntry rows.** Drafts whose `removedAt` is
 *    older than `FILES_SWEEP_DRAFT_RETENTION_DAYS` (default 30) get
 *    hard-deleted. The `Attachment` rows attached to those drafts
 *    cascade-remove (per the schema's `onDelete: Cascade`). Their
 *    file blobs become orphans, picked up by phase 2.
 *
 *    Why soft-delete first, sweep later: `DraftEntry.removedAt` is
 *    load-bearing for the multi-device 410 Gone finalize-tombstone
 *    path (see docs/entry/multi-device-editing.md). A peer device
 *    finalizing late needs the row to still exist so it gets 410
 *    Gone (vs 404 Not Found). After the retention window, the
 *    tombstone has served its purpose.
 *
 * 2. **Unlink orphaned file blobs.** Build an `expectedFiles` Set
 *    from live `Attachment.filePath` rows — for each row, register
 *    the primary filePath AND its derived `_opt.jpg` / `_thumb.jpg`
 *    variant paths (image extensions only; PDFs and other non-image
 *    types have no variants). Walk the `submissions/` subtree of
 *    STORAGE_PATH (skipping `branding/` + any `.uploads/` segments
 *    — those have their own owners); for each file encountered,
 *    skip if in the Set or newer than the grace cutoff, otherwise
 *    fs.unlink.
 *
 *    Single-Set design covers both primary-orphan and variant-
 *    orphan cases. A standalone `_opt.jpg` whose primary is already
 *    gone (e.g. submission DELETE using `fs.unlink` instead of
 *    `unlinkWithVariants` — separate gap) won't be in `expectedFiles`
 *    and gets unlinked on the next sweep.
 *
 *    Catches orphans from three paths:
 *    - Phase 1 above (draft reap cascade)
 *    - `SubmissionEntry` hard-delete: entry cascade
 *      removes Attachment rows, but the FK cascade doesn't unlink
 *      files
 *    - `Submission` hard-delete: same problem at the next level up
 *
 *    Grace period (`FILES_SWEEP_FILE_GRACE_MINUTES`, default 60)
 *    skips files newer than now − grace. Defense against the upload
 *    flow's `.tmp + rename` window — a file may live on disk
 *    briefly before its Attachment row is created.
 *
 * Invoked from the `files:sweep` CLI subcommand on a daily systemd
 * timer. Idempotent
 * and cheap on the steady-state empty case (one DB query for live
 * filePaths + a walk of the storage tree).
 *
 * Spec home: docs/platform/file-storage.md § "Retention sweep".
 */

import fs from "fs/promises";
import path from "node:path";
import prisma from "@/lib/db";
import { STORAGE_PATH } from "@/lib/settings";

export interface SweepResult {
  draftsReaped: number;
  filesUnlinked: number;
  bytesReclaimed: number;
}

const DEFAULT_DRAFT_RETENTION_DAYS = 30;
const DEFAULT_FILE_GRACE_MINUTES = 60;

/** Image extensions that ship `_opt.jpg` + `_thumb.jpg` variants
 *  alongside the primary (per save-image-upload.ts). PDFs and other
 *  non-image types have no variants. Mirrors the IMAGE_EXTS set in
 *  the GET /api/attachments/{id} handler. */
const IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"]);

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return fallback;
  const n = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(n)) return fallback;
  return n;
}

/** Recursively yield every file under `root` as a relative path
 *  from `root`. Returns no directories — only file entries.
 *  `skipDir` (when provided) lets the caller refuse to descend into
 *  a directory based on its relative path. */
async function* walkFiles(
  root: string,
  rel = "",
  options: { skipDir?: (relDir: string) => boolean } = {},
): AsyncGenerator<string> {
  const fullDir = path.join(root, rel);
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(fullDir, { withFileTypes: true });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
    throw err;
  }
  for (const entry of entries) {
    const childRel = rel ? path.join(rel, entry.name) : entry.name;
    if (entry.isDirectory()) {
      if (options.skipDir?.(childRel)) continue;
      yield* walkFiles(root, childRel, options);
    } else if (entry.isFile()) {
      yield childRel;
    }
  }
}

/** Decide whether to descend into a directory during the orphan-
 *  blob phase. Restricts the sweep to attachment territory and
 *  explicitly skips known non-attachment subtrees:
 *
 *  - `branding/` (root-level) — operator-uploaded logo assets
 *    managed by `pipetree brand:set --logo`, not tracked in
 *    Attachment.
 *  - `.uploads` (any depth) — resumable-upload staging chunks
 *    managed by the separate `uploads:sweep` command (which GCs
 *    them via UploadSession rows, not by walking the disk).
 *
 *  Anything outside `submissions/<id>/...` is non-attachment
 *  storage and must not be touched by this sweep. */
function isAttachmentDirectory(relDir: string): boolean {
  // First segment must be `submissions` for the dir to hold any
  // attachments. Root-level subtrees other than `submissions` are
  // skipped (e.g. `branding`).
  const firstSeg = relDir.split(path.sep)[0];
  if (firstSeg !== "submissions") return false;
  // Resumable-upload staging — owned by uploads:sweep, not us.
  if (relDir.split(path.sep).includes(".uploads")) return false;
  return true;
}

export async function sweepOrphanedFiles(): Promise<SweepResult> {
  const draftRetentionDays = parsePositiveInt(
    process.env.FILES_SWEEP_DRAFT_RETENTION_DAYS,
    DEFAULT_DRAFT_RETENTION_DAYS,
  );
  const fileGraceMinutes = parsePositiveInt(
    process.env.FILES_SWEEP_FILE_GRACE_MINUTES,
    DEFAULT_FILE_GRACE_MINUTES,
  );

  // STORAGE_PATH guard — defense against the unset / relative / "/"
  // cases. lib/settings.ts defaults to "" when the env var is
  // missing, which would walk the process cwd if we let it through.
  // Mirrors the safe-path posture restore:data uses for its wipe
  // target — refuse to operate without an explicit, absolute,
  // non-root storage root.
  if (!STORAGE_PATH) {
    throw new Error("files:sweep: STORAGE_PATH not set in environment");
  }
  if (!path.isAbsolute(STORAGE_PATH)) {
    throw new Error(`files:sweep: STORAGE_PATH must be absolute (got "${STORAGE_PATH}")`);
  }
  if (path.resolve(STORAGE_PATH) === "/") {
    throw new Error(`files:sweep: STORAGE_PATH resolves to filesystem root — refusing`);
  }

  // -- Phase 1: reap stale discarded drafts --
  // The draft retention cutoff uses removedAt — that's set on BOTH
  // finalize AND discard (per the schema doc), so this sweep reaps
  // both. Finalized drafts no longer serve a purpose after the 410
  // tombstone window; discarded drafts the same. Their attached
  // Attachment rows cascade-delete; the files become orphans for
  // phase 2.
  const draftCutoff = new Date(Date.now() - draftRetentionDays * 24 * 60 * 60 * 1000);
  const reapResult = await prisma.draftEntry.deleteMany({
    where: { removedAt: { not: null, lt: draftCutoff } },
  });
  const draftsReaped = reapResult.count;

  // -- Phase 2: unlink orphaned file blobs --
  // Build the "expected on disk" Set from live Attachment rows. For
  // each live filePath, register the primary AND its derived
  // variants (`_opt.jpg` + `_thumb.jpg` for image extensions; PDFs
  // and other non-image types have no variants). Then walk the
  // storage tree and unlink anything NOT in the Set.
  //
  // Single Set covers both primary-orphan and variant-orphan cases.
  // A standalone `_opt.jpg` without its primary (e.g. submission
  // DELETE that used `fs.unlink` instead of `unlinkWithVariants`)
  // won't appear in the Set since its hypothetical primary isn't
  // live → unlinked correctly.
  const liveAttachments = await prisma.attachment.findMany({ select: { filePath: true } });
  const expectedFiles = new Set<string>();
  for (const { filePath } of liveAttachments) {
    expectedFiles.add(filePath);
    const ext = path.extname(filePath).toLowerCase();
    if (IMAGE_EXTS.has(ext)) {
      const stem = filePath.slice(0, -ext.length);
      expectedFiles.add(`${stem}_opt.jpg`);
      expectedFiles.add(`${stem}_thumb.jpg`);
    }
  }

  const fileGraceCutoff = new Date(Date.now() - fileGraceMinutes * 60 * 1000);
  let filesUnlinked = 0;
  let bytesReclaimed = 0;

  for await (const relPath of walkFiles(STORAGE_PATH, "", {
    skipDir: (relDir) => !isAttachmentDirectory(relDir),
  })) {
    if (expectedFiles.has(relPath)) continue;

    // Grace period — skip files newer than the cutoff. Files just
    // landed by an upload handler that hasn't created the
    // Attachment row yet would otherwise get reaped on the very
    // first sweep that races the upload.
    const fullPath = path.join(STORAGE_PATH, relPath);
    let stat: import("node:fs").Stats;
    try {
      stat = await fs.stat(fullPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw err;
    }
    if (stat.mtime > fileGraceCutoff) continue;

    // Single fs.unlink — every file is treated individually whether
    // primary or variant. Using `unlinkWithVariants` here would
    // double-unlink (we'd call it once for the primary, then again
    // when the walk reaches each variant). Per-file unlink is
    // idempotent against the ENOENT case.
    try {
      await fs.unlink(fullPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw err;
    }
    filesUnlinked += 1;
    bytesReclaimed += stat.size;
  }

  return { draftsReaped, filesUnlinked, bytesReclaimed };
}
