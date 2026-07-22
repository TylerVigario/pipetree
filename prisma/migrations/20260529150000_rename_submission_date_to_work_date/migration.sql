-- Rename Submission.date -> workDate: a mechanical naming fix. `date` was
-- ambiguous (work-day? submit moment?); `workDate` names the operator-chosen
-- calendar day the field work was done, distinct from `submittedAt`.
--
-- Pure rename — no data or type change (the @db.Date calendar-day retype is a
-- separate follow-up). The dependent indexes are renamed to match Prisma's
-- generated names so the schema stays drift-free.

ALTER TABLE "Submission" RENAME COLUMN "date" TO "workDate";

ALTER INDEX "Submission_date_userId_projectId_key" RENAME TO "Submission_workDate_userId_projectId_key";
ALTER INDEX "Submission_userId_date_idx" RENAME TO "Submission_userId_workDate_idx";
