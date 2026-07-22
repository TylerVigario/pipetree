-- Drop the legacy Tap table and the transient back-pointer columns
-- on the split tables. This is the contract step of the
-- tap split's expand-and-contract sequence:
--
--   * Sub-PR 1: created MainlineTap + BranchTap, backfilled from Tap,
--     started dual-writing from inspection writers.
--   * Sub-PR 2: switched every reader off Tap onto MainlineTap +
--     BranchTap.
--   * Sub-PR 3: dropped the Tap-leg writes, loosened tapId to
--     nullable on both new tables, moved the /api/mainline-taps/{id}
--     PATCH lookup off `tapId` onto the native primary key.
--   * Sub-PR 4 (this migration): drops the tapId back-pointer
--     columns and the Tap table itself.
--
-- Tap has no inbound foreign keys (it was a leaf — every FK was
-- outbound to Submission / Project / Property / SubmissionEntry), so
-- a plain DROP TABLE is sufficient; the table's own indexes and the
-- outbound FK constraints go with it. The DROP COLUMN statements
-- take the @unique indexes on tapId along with the column.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "MainlineTap" DROP COLUMN "tapId";
ALTER TABLE "BranchTap"   DROP COLUMN "tapId";

DROP TABLE "Tap";
