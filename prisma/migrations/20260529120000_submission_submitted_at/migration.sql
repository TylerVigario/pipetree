-- Submission: split the work-day from the submit instant.
--
-- `date` is the work-day (a calendar day; `@@unique([date, userId,
-- projectId])`). Add `submittedAt` — the instant status flips to submitted —
-- and DROP the stored `isLate`. Lateness is now DERIVED from `submittedAt` +
-- `date` + the `hardCutoffTime` setting (see `deriveIsLate` in
-- src/lib/timezone.ts); the moment is the source of truth, not a frozen bool.
--
-- Backfill `submittedAt` for non-draft rows:
--   * earliest `submission_submitted` Event's `recordedAt` where the audit
--     row survives (the robust, accurate source); else
--   * the work-day start (`date`, stored as the project TZ's midnight), which
--     is before any cutoff → those rows derive as on-time.
-- Audit rows were lost for some historical submissions during the Event
-- standardization, so the fallback is load-bearing in production. Drafts
-- (never submitted) keep a NULL `submittedAt`.

ALTER TABLE "Submission" ADD COLUMN "submittedAt" TIMESTAMP(3);

UPDATE "Submission" s
SET "submittedAt" = COALESCE(
  (SELECT MIN(e."recordedAt")
     FROM "Event" e
    WHERE e."action" = 'submission_submitted'
      AND e."targetType" = 'submission'
      AND e."targetId" = s."id"),
  s."date"
)
WHERE s."status" <> 'draft';

-- Intentional: `isLate` is replaced by derivation from `submittedAt` (added
-- above) + `date` + `hardCutoffTime` (`deriveIsLate`). The only readers were
-- server-side (dashboard count, email stats) and are swapped in the same
-- change; no client parses a stored `isLate`.
-- squawk-ignore ban-drop-column
ALTER TABLE "Submission" DROP COLUMN "isLate";
