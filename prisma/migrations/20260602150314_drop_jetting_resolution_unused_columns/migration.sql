-- Drop three columns from the jetting *resolution* tables
-- (MainlineJetting / LateralJetting / BranchJetting) and their
-- cleaningMethod indexes. Contract step of the jetting-cleanup
-- expand-and-contract series.
--
-- Companion expand steps, both already shipped:
--   First — made `cleaningMethod` nullable and selected it out via a
--          client-level `omit` in db.ts (stops reads), removed it from
--          the create paths/forms (stops writes). Jetting IS the
--          cleaning technique; a mechanical method never belonged here.
--   Second — relocated `dewatering` + `plugRequired` (planning flags that
--          describe the *request*, not the resolution) to the
--          *JettingRequest tier; dropped them from the resolution writes.
--
-- Per docs/deployment.md "Migration backward-compatibility": the
-- forward-compat invariant holds because the deployed code (from
-- both expand releases) neither reads nor writes these columns. The brief
-- OLD-code-vs-NEW-schema window between migrate completion and the
-- pipetree.service restart sees in-memory code that doesn't reference
-- them. This same PR also removes the now-redundant db.ts omit.
--
-- Squawk's ban-drop-column rule blocks this migration; the
-- excluded_paths entry in .squawk.toml covers it with full justification.

SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- Drop each index explicitly before its column. IF EXISTS makes the
-- migration retry-safe if a partial earlier run already removed the index.
DROP INDEX IF EXISTS "MainlineJetting_cleaningMethod_idx";
DROP INDEX IF EXISTS "LateralJetting_cleaningMethod_idx";
DROP INDEX IF EXISTS "BranchJetting_cleaningMethod_idx";

ALTER TABLE "MainlineJetting" DROP COLUMN "cleaningMethod",
DROP COLUMN "dewatering",
DROP COLUMN "plugRequired";

ALTER TABLE "LateralJetting" DROP COLUMN "cleaningMethod",
DROP COLUMN "dewatering",
DROP COLUMN "plugRequired";

ALTER TABLE "BranchJetting" DROP COLUMN "cleaningMethod",
DROP COLUMN "dewatering",
DROP COLUMN "plugRequired";
