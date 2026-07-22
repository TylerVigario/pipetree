-- Drop the `Attachment.deletedAt` column and its delta-endpoint
-- cursor index. Contract step of the deletedAt expand-and-contract series.
--
-- Companion to the expand step (which refactored
-- every reader to stop filtering on `deletedAt IS NULL`, switched
-- the DELETE handler to hard-delete + audit-event snapshot,
-- switched the /changes delta endpoint to query the Event table
-- for the deletion channel, and ran a data migration purging all
-- non-NULL rows). No code references `deletedAt` anymore — this
-- contracts the schema to match the new behavior.
--
-- Per docs/deployment.md "Migration backward-compatibility": the
-- forward-compat invariant is satisfied because the expand step already shipped
-- code that doesn't read this column. The brief OLD-code-vs-NEW-
-- schema window between migrate completion and pipetree.service
-- restart sees in-memory code that doesn't reference the dropped
-- column. Squawk's ban-drop-column rule blocks this migration;
-- excluded_paths entry in .squawk.toml covers it with full
-- justification.

SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- Drop the index explicitly before the column so the column drop's
-- CASCADE behavior doesn't pick up anything we didn't expect.
-- IF EXISTS makes the migration retry-safe if a partial earlier
-- run already removed the index.
DROP INDEX IF EXISTS "Attachment_submissionId_deletedAt_idx";

ALTER TABLE "Attachment" DROP COLUMN "deletedAt";
