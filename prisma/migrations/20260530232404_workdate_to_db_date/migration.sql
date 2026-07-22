-- Retype Submission.workDate from `timestamp` to `date`: the work-day is
-- a calendar day, not a point on the universal timeline. Storing it as a
-- timestamp forced an arbitrary time-of-day and left it TZ-ambiguous.
--
-- Data conversion: existing rows store the work-day as an LA-anchored naive
-- timestamp (`parseLocalDate` wrote LA-midnight; Prisma persisted its UTC
-- wall-clock). Recover the calendar day the app currently presents by reading
-- the naive value as a UTC instant, converting to the work zone, and taking the
-- date — exactly what the `calendarDay` / `toDateString` read path emits today.
-- (Plain `workDate::date` is equivalent for every current row, where the stored
-- time is >= 07:00 UTC; the explicit form is robust to any earlier-of-day value.)
ALTER TABLE "Submission"
  ALTER COLUMN "workDate" SET DATA TYPE DATE
  USING ((("workDate" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Los_Angeles')::date);
