-- Drop SubmissionEntry.deletedAt + its delta-endpoint cursor index.
-- Sub-PR 10 of the audit overhaul — the soft-delete pattern retires.
--
-- Post-cutover behavior:
--   - DELETE handlers hard-delete via `prisma.submissionEntry.delete()`.
--     Prisma `onDelete: Cascade` on the typed children + MainlineTap /
--     BranchTap / Attachment relations cleans up dependents.
--   - The deletion `Event` row (action = submission_entry_deleted,
--     payload = { before: <full typed-entry snapshot> }) recorded
--     BEFORE the delete inside the same transaction is the only
--     surviving record of what existed.
--   - The /api/submissions/{id}/changes delta endpoint queries
--     `Event` for `submission_entry_deleted` events with
--     `recordedAt > since` and
--     `payload.before.entry.submissionId = <submissionId>` (the
--     typed-child snapshot nests the base SubmissionEntry row under
--     `entry`, so submissionId lives one level deep) instead of
--     reading `submissionEntry.deletedAt > since`.
--
-- DROP COLUMN cascades to the dependent index; the @@index in
-- schema.prisma went away with the column. Squawk's ban-drop-column
-- rule blocks this migration; excluded_paths entry in .squawk.toml
-- covers it with full justification.

SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- The index references the dropped column, so it goes too. Drop it
-- explicitly before the column drop so the column drop's CASCADE
-- behavior doesn't pick up anything we didn't expect.
DROP INDEX IF EXISTS "SubmissionEntry_submissionId_deletedAt_idx";

ALTER TABLE "SubmissionEntry" DROP COLUMN "deletedAt";
