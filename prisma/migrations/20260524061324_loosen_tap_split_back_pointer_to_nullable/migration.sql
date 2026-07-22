-- Loosen the transient Tap back-pointer columns to nullable.
--
-- MainlineTap.tapId + BranchTap.tapId were populated by the sub-PR 1
-- backfill (each row carrying its source Tap.id) and by the dual-
-- write writers in sub-PRs 1+2. Sub-PR 3 stops writing to the legacy
-- Tap table entirely, so new MainlineTap / BranchTap inserts have no
-- Tap row to point at — the columns must allow NULL going forward.
--
-- Backfilled rows keep their existing non-null values; the @unique
-- constraint still applies (Postgres treats NULLs as distinct under a
-- standard unique index, so multiple null tapIds coexist fine).
--
-- Sub-PR 4 drops the column entirely when the Tap table goes away.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "MainlineTap" ALTER COLUMN "tapId" DROP NOT NULL;
ALTER TABLE "BranchTap"   ALTER COLUMN "tapId" DROP NOT NULL;
