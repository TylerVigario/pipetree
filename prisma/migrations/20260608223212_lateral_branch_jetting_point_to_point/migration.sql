-- Add the point-to-point spec (pipeSystem + from/to) to the lateral and
-- branch jetting requests, mirroring the inspection tables.
--
-- EXPAND PHASE. The column DEFAULT does two jobs and then stays put for
-- the upgrade window:
--   1. Backfill: `ADD COLUMN ... NOT NULL DEFAULT <whole-line>` fills
--      every pre-existing row with the whole-line run, and (being a
--      non-volatile constant) keeps the ADD a fast, rewrite-free
--      metadata op.
--        lateral → M→F (mainline to foundation)
--        branch  → B→F (branch tap on the lateral to the foundation; the
--                  B end's id is blank on backfilled rows until re-entered)
--   2. Upgrade-window cushion: during pipetree-upgrade.service the old
--      runtime keeps serving until try-restart, so it can briefly insert
--      a jetting request without these columns. The DEFAULT lets that
--      insert succeed (it lands the whole-line run) instead of failing a
--      NOT NULL check.
--
-- New writes from the new runtime are already enforced explicit at the
-- zod layer (refineAccessPointPair), so the DEFAULT is never silently
-- relied on going forward. A contract migration drops these DEFAULTs once
-- this release is deployed to prod (no old runtime left).

-- BranchJettingRequest
ALTER TABLE "BranchJettingRequest"
  ADD COLUMN "pipeSystem" "PipeSystem" NOT NULL DEFAULT 'sewer',
  ADD COLUMN "fromType" "AccessPointType" NOT NULL DEFAULT 'B',
  ADD COLUMN "fromId" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "toType" "AccessPointType" NOT NULL DEFAULT 'F',
  ADD COLUMN "toId" TEXT NOT NULL DEFAULT '';

-- LateralJettingRequest
ALTER TABLE "LateralJettingRequest"
  ADD COLUMN "pipeSystem" "PipeSystem" NOT NULL DEFAULT 'sewer',
  ADD COLUMN "fromType" "AccessPointType" NOT NULL DEFAULT 'M',
  ADD COLUMN "fromId" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "toType" "AccessPointType" NOT NULL DEFAULT 'F',
  ADD COLUMN "toId" TEXT NOT NULL DEFAULT '';
