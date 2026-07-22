-- CustomerAccess.attemptTime (a bare TIME) -> attemptedAt (a TIMESTAMPTZ
-- instant). A bare time forces recovering the date from the owning
-- submission's work-day; the instant is self-contained.
--
-- Backfill combines the old time-of-day with the work-day in the project TZ
-- (America/Los_Angeles), the same combine the client now does on write:
--   1. (Submission.date AT TIME ZONE 'UTC' AT TIME ZONE 'America/Los_Angeles')::date
--      = the LA work-day (Submission.date is still a `timestamp` holding
--        LA-midnight as a UTC wall-clock until the workDate -> @db.Date PR).
--   2. + attemptTime = the LA wall-clock of the attempt (naive timestamp).
--   3. AT TIME ZONE 'America/Los_Angeles' = the corresponding UTC instant.
-- CustomerAccess.id == SubmissionEntry.id (CTI child), so the join is on id.
-- attemptTime was NOT NULL, so attemptedAt backfills for every row.

ALTER TABLE "CustomerAccess" ADD COLUMN "attemptedAt" TIMESTAMPTZ(6);

UPDATE "CustomerAccess" ca
SET "attemptedAt" = (
  (
    (s."date" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Los_Angeles')::date
    + ca."attemptTime"
  ) AT TIME ZONE 'America/Los_Angeles'
)
FROM "SubmissionEntry" se
JOIN "Submission" s ON s."id" = se."submissionId"
WHERE ca."id" = se."id";

ALTER TABLE "CustomerAccess" ALTER COLUMN "attemptedAt" SET NOT NULL;

ALTER TABLE "CustomerAccess" DROP COLUMN "attemptTime";
