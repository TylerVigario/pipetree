-- CONTRACT PHASE — pairs with the expand migration
-- 20260608223212_lateral_branch_jetting_point_to_point.
--
-- That migration added pipeSystem + from/to to the lateral/branch jetting
-- requests as NOT NULL DEFAULT <whole-line>. The default did two jobs:
-- backfill pre-existing rows, and keep the migrate→restart upgrade window
-- backward-compatible (the old runtime could still insert without the new
-- columns). Now that the expand release (v2.116.0) is deployed to prod, no old
-- runtime remains — every running process writes explicit values (the zod
-- create schema enforces it). Drop the defaults so an omitted insert fails
-- at the DB level too, rather than silently landing the whole-line run.
--
-- Window-safe: the deployed runtime always supplies these columns, so it
-- never relies on the default — dropping it can't break an in-flight
-- insert during this migration's own restart window.

-- BranchJettingRequest
ALTER TABLE "BranchJettingRequest" ALTER COLUMN "pipeSystem" DROP DEFAULT,
ALTER COLUMN "fromType" DROP DEFAULT,
ALTER COLUMN "fromId" DROP DEFAULT,
ALTER COLUMN "toType" DROP DEFAULT,
ALTER COLUMN "toId" DROP DEFAULT;

-- LateralJettingRequest
ALTER TABLE "LateralJettingRequest" ALTER COLUMN "pipeSystem" DROP DEFAULT,
ALTER COLUMN "fromType" DROP DEFAULT,
ALTER COLUMN "fromId" DROP DEFAULT,
ALTER COLUMN "toType" DROP DEFAULT,
ALTER COLUMN "toId" DROP DEFAULT;
