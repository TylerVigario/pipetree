---
implementedBy:
  - src/lib/attachments/save-attachment.ts
  - src/lib/files/sweep.ts
  - src/app/api/attachments/[id]/route.ts
  - src/app/api/attachments/route.ts
stability: current
---

# File Storage

Contract for on-disk storage of uploaded files (submission attachments, entry photos, draft photos) and their served representation.

## Path layout

All files live under a single `STORAGE_PATH` root (deployment config, not spec). Every attachment is stored under its owning submission's subtree:

```text
submissions/{submissionId}/{categoryCode}/                          ← submission-scope attachments (Map / JSA / Documents / Other)
submissions/{submissionId}/entries/{entryId}/{categoryCode}/        ← entry-scope attachments (finalized)
submissions/{submissionId}/drafts/{draftId}/{categoryCode}/         ← entry-scope attachments (pre-finalization draft)
```

Paths use numeric IDs (submissionId, entryId, draftId) and category code segments down to the leaf directory; the filename itself is a UUID stem ([`save-attachment.ts`](../../src/lib/attachments/save-attachment.ts) generates it via `crypto.randomUUID()`). `Attachment.filePath` is the source of truth — the on-disk shape carries no semantic ordering, just collision-free identity. Submission-id in every path means "all files for this submission" is one subtree — `rm -rf submissions/{id}/` handles deletion cascades cleanly.

**Draft attachments are under their submission, not a top-level tree.** Pre-finalization uploads attach to `draftId`; on finalize, the DB row's `draftId` clears and `entryId` is set — the file itself stays at its `drafts/{draftId}/...` path on disk. `filePath` is the source of truth; finalize doesn't move blobs.

## Image variants

Every uploaded image produces three files sharing the same UUID stem:

```text
submissions/17/entries/42/usa_marks/
  <uuid>.jpg          ← original (untouched)
  <uuid>_opt.jpg      ← optimized (3072px longest edge, 90% JPEG)
  <uuid>_thumb.jpg    ← thumbnail (256px longest edge, 70% JPEG)
```

The original is canonical and retained; `_opt` and `_thumb` are derived. Variant generation is **blocking** on upload — the request awaits both variants before responding — with a graceful fallback: if variant generation throws, the original is still saved and the upload succeeds (the error is logged and variants can be rebuilt later via the `images:generate` CLI subcommand — `npm run pipetree -- images:generate` in dev, `pipetree images:generate` on prod).

The `_opt` variant is the full-view artifact (zoom, download). The `_thumb` variant is the list/grid artifact. **Originals are never served to clients** — the byte-serving endpoint requires `?variant=opt` or `?variant=thumb` for image attachments and 400s if neither is set. Non-image files (PDFs, etc.) are served as-is because they have no variants.

## Access

`GET /api/attachments/{id}` serves file bytes over an authenticated route. The on-disk path is derived server-side from the `Attachment` row — it never appears in the URL.

- **Authorization.** Lookup is by `Attachment.id`; the request must belong to a user with access to the owning submission (`Attachment.submission.userId`). Soft-deleted rows (`deletedAt IS NOT NULL`) return 404.
- **Image variants.** `?variant=opt` and `?variant=thumb` are **required** for image attachments and **rejected** for non-images. The server expands the variant onto `Attachment.filePath` to find the right blob.
- **Download.** `?download=1` adds a `Content-Disposition: attachment` header. Without it, the response is inline.
- **Traversal guard.** The resolved absolute path is re-validated to lie under `STORAGE_PATH` as defense-in-depth. (`filePath` originates from a vetted DB write, but the check stays.)
- **Caching.** `Cache-Control: private, max-age=86400`. Files don't mutate in place — a replaced attachment gets a new `filePath` — so long cache is safe.
- **Share-scoped sibling.** `GET /api/share/{token}/attachments/{id}` serves the same bytes anonymously, authorized by a share-link capability token for exactly the attachments of its submission ([share-links.md](share-links.md)). Both routes delegate the byte-serving core (variant discipline, traversal guard, headers) to `serveAttachmentBytes` in [`src/lib/files/serve-attachment.ts`](../../src/lib/files/serve-attachment.ts) — authorization stays in the routes.

## Lifecycle

### Delete

- `DELETE /api/attachments/{id}` is a **hard-delete**: it removes the `Attachment` row in a transaction with the `attachment_deleted` audit `Event` snapshot, then unlinks the primary blob + `_opt`/`_thumb` variants via `unlinkWithVariants`. Idempotent on missing row. The pre-delete snapshot lives in `Event.payload.before` (Event has no FK on `targetId`, so the row survives the Attachment's deletion).
- **Cascaded physical unlink at submission DELETE.** `DELETE /api/submissions/{id}` (allowed on draft or archived submissions) collects every `Attachment` row owned by the submission and calls `fs.unlink(filePath)` on each one before the DB cascade wipes the rows. A missing file is not an error. (Variant gap below.)

**Entry-level DELETE** (typed entry routes per [`../entry/entry-api-surface.md`](../entry/entry-api-surface.md) § "DELETE handler pattern") is hard-delete; the entry's `Attachment` rows cascade-remove via Prisma `onDelete: Cascade`. The cascade doesn't unlink blobs — the retention sweep below catches them.

**Draft discard.** Soft-deletes the `DraftEntry` row (`DraftEntry.removedAt` is set, see [`../entry/entry-storage.md`](../entry/entry-storage.md) § "Drafts"). The draft's `Attachment` rows are not directly mutated by discard; they ride along with the soft-deleted draft. The row stays for the multi-device 410 Gone finalize-tombstone window; the retention sweep below reaps it after `FILES_SWEEP_DRAFT_RETENTION_DAYS`.

**Finalize.** Draft attachments transfer ownership to the finalized entry via a DB update (`draftId` cleared, `entryId` set). The files stay at their draft paths on disk — no rename, no move. The `filePath` column remains authoritative.

### Retention sweep

`pipetree-files-sweep.service` runs daily (timer at 02:30, before the operator-side `backup-pipetree.timer` at 03:04 so the day's backup captures the post-sweep tree). Two phases:

1. **Reap stale `DraftEntry` rows.** `DELETE FROM "DraftEntry" WHERE removedAt < now - FILES_SWEEP_DRAFT_RETENTION_DAYS` (default 30 days). The draft's `Attachment` rows cascade-remove with the draft.
2. **Unlink orphan file blobs.** Build an `expectedFiles` Set from live `Attachment.filePath` rows — for each row, register the primary filePath plus its derived `_opt.jpg` / `_thumb.jpg` variants (image extensions only; PDFs and other non-image types have no variants). Walk the `submissions/` subtree of `$STORAGE_PATH` (skipping `branding/` and any `.uploads/` subdirs — those have their own owners). For each file encountered, skip if it's in `expectedFiles` or its mtime is newer than `FILES_SWEEP_FILE_GRACE_MINUTES` (default 60); otherwise `fs.unlink`.

The single-Set design covers both primary-orphan and variant-orphan cases: a stranded `_opt.jpg` whose primary is already gone (e.g. submission DELETE that used `fs.unlink` instead of `unlinkWithVariants`) won't be in `expectedFiles` and gets cleaned up on the next sweep.

The grace period defends against the upload flow's `.tmp + rename` window — a file may live on disk briefly before the `Attachment` row is created.

Subtree scoping is deliberate. The sweep MUST NOT touch:

- `branding/` — operator-uploaded logo assets managed by `pipetree brand:set --logo`, not tracked in `Attachment`.
- `submissions/*/.uploads/` — resumable-upload staging chunks managed by `uploads:sweep` via `UploadSession` rows.

Logs a single summary line each run (matches the `uploads:sweep` idiom). Operator config:

| Env var | Default | Purpose |
|---|---|---|
| `FILES_SWEEP_DRAFT_RETENTION_DAYS` | 30 | How long a soft-deleted draft persists before reap |
| `FILES_SWEEP_FILE_GRACE_MINUTES` | 60 | Skip files newer than `now - grace` (in-flight uploads) |

### Known gap

**Variants not unlinked at submission DELETE.** The submission DELETE handler calls `fs.unlink(filePath)` but not `unlinkWithVariants`, so the generated `_opt` and `_thumb` blobs are left as orphans on disk even when their parent `Attachment` row and primary blob are gone. The retention sweep catches them on its next run (the orphan-file phase walks the full tree). A direct fix in the submission DELETE handler is a separate, narrower PR.
