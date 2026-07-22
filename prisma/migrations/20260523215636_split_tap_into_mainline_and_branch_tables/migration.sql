-- Split Tap into MainlineTap + BranchTap (expand phase).
--
-- Adds two new tables that replace the single Tap union-table where
-- `branchId IS NULL` discriminates mainline-flavor rows from branch-
-- flavor rows. The new tables eliminate the dual-nullable obligation
-- columns (`obligationLevel` + `branchObligationLevel`) and make the
-- "exactly one per row" invariant a schema-level guarantee.
--
-- This is the EXPAND step in the expand-and-contract sequence for
-- the Tap split:
--   - Expand (this migration): create MainlineTap + BranchTap,
--     backfill from existing Tap rows. Tap stays in place; nothing
--     reads from the new tables yet. Inspection writers start dual-
--     writing in this same PR so the new tables stay in sync going
--     forward.
--   - Use (sub-PR 2): reader paths switch to the new tables.
--   - Contract (sub-PR 4): drop Tap.
--
-- Forward-compat: additive. Old code keeps reading/writing Tap; new
-- tables are populated but unused by readers.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "MainlineTap" (
  "id"              SERIAL                NOT NULL,
  -- Transient 1:1 back-pointer to the legacy Tap row. Dropped in
  -- the contract-phase migration (sub-PR 4) when Tap goes away.
  "tapId"           INTEGER               NOT NULL,
  "entryId"         INTEGER               NOT NULL,
  "submissionId"    INTEGER               NOT NULL,
  "projectId"       INTEGER               NOT NULL,
  "propertyId"      INTEGER               NOT NULL,
  "building"        TEXT,
  "lateralId"       TEXT                  NOT NULL DEFAULT 'L1',
  "location"        DOUBLE PRECISION      NOT NULL,
  "obligationLevel" "TapObligationLevel"  NOT NULL,
  "createdAt"       TIMESTAMP(3)          NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "MainlineTap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchTap" (
  "id"                    SERIAL                       NOT NULL,
  -- Transient 1:1 back-pointer to the legacy Tap row. Dropped in
  -- the contract-phase migration (sub-PR 4) when Tap goes away.
  "tapId"                 INTEGER                      NOT NULL,
  "entryId"               INTEGER                      NOT NULL,
  "submissionId"          INTEGER                      NOT NULL,
  "projectId"             INTEGER                      NOT NULL,
  "propertyId"            INTEGER                      NOT NULL,
  "building"              TEXT,
  "lateralId"             TEXT                         NOT NULL DEFAULT 'L1',
  "branchId"              TEXT                         NOT NULL,
  "location"              DOUBLE PRECISION             NOT NULL,
  "branchObligationLevel" "BranchTapObligationLevel"   NOT NULL DEFAULT 'requested',
  "createdAt"             TIMESTAMP(3)                 NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "BranchTap_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MainlineTap_tapId_key"          ON "MainlineTap"("tapId");
CREATE INDEX "MainlineTap_projectId_idx"             ON "MainlineTap"("projectId");
CREATE INDEX "MainlineTap_propertyId_lateralId_idx"  ON "MainlineTap"("propertyId", "lateralId");
CREATE INDEX "MainlineTap_entryId_idx"               ON "MainlineTap"("entryId");
CREATE INDEX "MainlineTap_submissionId_idx"          ON "MainlineTap"("submissionId");

-- CreateIndex
CREATE UNIQUE INDEX "BranchTap_tapId_key"                    ON "BranchTap"("tapId");
CREATE INDEX "BranchTap_projectId_idx"                       ON "BranchTap"("projectId");
CREATE INDEX "BranchTap_propertyId_lateralId_idx"            ON "BranchTap"("propertyId", "lateralId");
CREATE INDEX "BranchTap_propertyId_lateralId_branchId_idx"   ON "BranchTap"("propertyId", "lateralId", "branchId");
CREATE INDEX "BranchTap_entryId_idx"                         ON "BranchTap"("entryId");
CREATE INDEX "BranchTap_submissionId_idx"                    ON "BranchTap"("submissionId");

-- AddForeignKey
ALTER TABLE "MainlineTap" ADD CONSTRAINT "MainlineTap_entryId_fkey"
  FOREIGN KEY ("entryId") REFERENCES "SubmissionEntry"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MainlineTap" ADD CONSTRAINT "MainlineTap_submissionId_fkey"
  FOREIGN KEY ("submissionId") REFERENCES "Submission"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MainlineTap" ADD CONSTRAINT "MainlineTap_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MainlineTap" ADD CONSTRAINT "MainlineTap_propertyId_fkey"
  FOREIGN KEY ("propertyId") REFERENCES "Property"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchTap" ADD CONSTRAINT "BranchTap_entryId_fkey"
  FOREIGN KEY ("entryId") REFERENCES "SubmissionEntry"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BranchTap" ADD CONSTRAINT "BranchTap_submissionId_fkey"
  FOREIGN KEY ("submissionId") REFERENCES "Submission"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BranchTap" ADD CONSTRAINT "BranchTap_projectId_fkey"
  FOREIGN KEY ("projectId") REFERENCES "Project"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "BranchTap" ADD CONSTRAINT "BranchTap_propertyId_fkey"
  FOREIGN KEY ("propertyId") REFERENCES "Property"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

-- Preflight: verify the union-table invariant before backfill, so
-- a bad row surfaces with a descriptive error rather than a generic
-- "null value in column violates not-null constraint" mid-INSERT.
-- The Tap schema documents:
--   * obligationLevel required when branchId IS NULL
--   * branchObligationLevel required when branchId IS NOT NULL
-- If either invariant is violated, the matching NOT NULL on the
-- destination column would block the INSERT — but with a generic
-- error pointing at the column, not the rule that was broken. The
-- preflight reports row count + which invariant for fast diagnosis.
DO $$
DECLARE
  mainline_violations INTEGER;
  branch_violations   INTEGER;
BEGIN
  SELECT COUNT(*) INTO mainline_violations
    FROM "Tap"
    WHERE "branchId" IS NULL AND "obligationLevel" IS NULL;
  IF mainline_violations > 0 THEN
    RAISE EXCEPTION
      'Tap split backfill aborting: % row(s) have branchId IS NULL but obligationLevel IS NULL (mainline-tap invariant violation). Fix the data and re-run.',
      mainline_violations;
  END IF;

  SELECT COUNT(*) INTO branch_violations
    FROM "Tap"
    WHERE "branchId" IS NOT NULL AND "branchObligationLevel" IS NULL;
  IF branch_violations > 0 THEN
    RAISE EXCEPTION
      'Tap split backfill aborting: % row(s) have branchId IS NOT NULL but branchObligationLevel IS NULL (branch-tap invariant violation). Fix the data and re-run.',
      branch_violations;
  END IF;
END $$;

-- Backfill: split existing Tap rows by branchId. Mainline-flavor
-- rows (branchId IS NULL) become MainlineTap rows; branch-flavor
-- rows (branchId IS NOT NULL) become BranchTap rows. Each new-table
-- row carries `tapId = Tap.id` as a transient 1:1 back-pointer so
-- dual-write update paths can match by stable id (not by natural
-- key, which isn't enforced unique on Tap).
INSERT INTO "MainlineTap" (
  "tapId", "entryId", "submissionId", "projectId", "propertyId",
  "building", "lateralId", "location", "obligationLevel", "createdAt"
)
SELECT
  "id", "entryId", "submissionId", "projectId", "propertyId",
  "building", "lateralId", "location", "obligationLevel", "createdAt"
FROM "Tap"
WHERE "branchId" IS NULL;

INSERT INTO "BranchTap" (
  "tapId", "entryId", "submissionId", "projectId", "propertyId",
  "building", "lateralId", "branchId", "location",
  "branchObligationLevel", "createdAt"
)
SELECT
  "id", "entryId", "submissionId", "projectId", "propertyId",
  "building", "lateralId", "branchId", "location",
  "branchObligationLevel", "createdAt"
FROM "Tap"
WHERE "branchId" IS NOT NULL;
