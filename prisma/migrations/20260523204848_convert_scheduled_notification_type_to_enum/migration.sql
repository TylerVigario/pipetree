-- ScheduledNotificationType: convert SentNotification.type from String to enum.
--
-- Closes a vestige that escaped the lookup-table → enum sweep.
-- Both possible values in this column are written by
-- src/lib/notifications/notifications.ts which only emits valid enum
-- members ('warning_reminder' | 'late_notification'); the USING cast
-- is value-safe.
--
-- Single-instance deployment (see docs/deployment.md "Upgrade flow")
-- runs migrate-then-start as a sequence — old code never coexists
-- with the new enum schema, so the changing-column-type forward-compat
-- concern doesn't apply here. The path-based bypass for that rule
-- lives in .squawk.toml's excluded_paths (the inline -- squawk-ignore
-- comment documented in deployment.md doesn't actually suppress the
-- exit code in squawk 2.53.0).

SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- CreateEnum
CREATE TYPE "ScheduledNotificationType" AS ENUM ('warning_reminder', 'late_notification');

-- AlterTable
ALTER TABLE "SentNotification"
  ALTER COLUMN "type" TYPE "ScheduledNotificationType"
  USING "type"::"ScheduledNotificationType";
