-- Convert three closed-set String columns to Postgres enums.
--
-- All three were vestiges that escaped the lookup-table → enum
-- sweep:
--
--   * ImageMetadata.captureSource: had a comment-only constraint
--     "camera" | "library". Only ever written by the upload form via
--     src/lib/files/photo-metadata.ts, which already validates against
--     that closed set at the application layer.
--   * User.role: better-auth admin plugin role. Only the three values
--     admin / manager / operator are wired (see src/lib/auth/server.ts);
--     "viewer" lives in CLAUDE.md as aspirational but has no code path.
--     better-auth reads the column as a string at runtime; Postgres
--     enums surface as strings in the Prisma client, so the plugin
--     contract is unaffected.
--   * SentNotification.channel: only "email" is wired today
--     (src/lib/notifications/notifications.ts); enum exists so future
--     channels (sms, push, etc.) land as migrations rather than
--     string-literal drift.
--
-- Each USING cast is value-safe (every existing row already matches
-- one of the enum members). Single-instance RPM deploy runs migrate-
-- then-start atomically, so the changing-column-type forward-compat
-- concern doesn't apply.

SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- CreateEnum
CREATE TYPE "CaptureSource" AS ENUM ('camera', 'library');
CREATE TYPE "UserRole" AS ENUM ('admin', 'manager', 'operator');
CREATE TYPE "NotificationChannel" AS ENUM ('email');

-- AlterTable: ImageMetadata.captureSource (no default to juggle)
ALTER TABLE "ImageMetadata"
  ALTER COLUMN "captureSource" TYPE "CaptureSource"
  USING "captureSource"::"CaptureSource";

-- AlterTable: User.role (drop default → ALTER → re-add default; Postgres
-- doesn't let you ALTER a column type while a default of a different
-- type is attached).
ALTER TABLE "User" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "User"
  ALTER COLUMN "role" TYPE "UserRole"
  USING "role"::"UserRole";
ALTER TABLE "User" ALTER COLUMN "role" SET DEFAULT 'operator';

-- AlterTable: SentNotification.channel (same drop-then-re-add dance)
ALTER TABLE "SentNotification" ALTER COLUMN "channel" DROP DEFAULT;
ALTER TABLE "SentNotification"
  ALTER COLUMN "channel" TYPE "NotificationChannel"
  USING "channel"::"NotificationChannel";
ALTER TABLE "SentNotification" ALTER COLUMN "channel" SET DEFAULT 'email';
