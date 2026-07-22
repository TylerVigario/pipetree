-- Audit Event table foundation — sub-PR 1 of the audit overhaul.
--
-- Creates the canonical, append-only `Event` table with its three
-- enums (EventAction, EventTargetType, EventActorSource) and the
-- BEFORE-UPDATE-OR-DELETE trigger that enforces immutability at the
-- DB layer. No writers yet (sub-PR 3), no readers yet (sub-PR 5),
-- and no backfill from the legacy SubmissionAudit + EntryAudit tables
-- yet (sub-PR 6). Table sits empty post-migration.
--
-- Design highlights (full rationale in the schema docblocks):
--   * Append-only enforced via `BEFORE UPDATE OR DELETE` trigger that
--     RAISEs. Portable across roles; doesn't depend on GRANT/REVOKE
--     with environment-specific role names.
--   * No foreign keys on Event. All three polymorphic identifier
--     columns (`targetId`, `actorUserId`, `actorTokenId`) are plain
--     integers — audit row survives deletion of anything it references,
--     and there's no FK-driven UPDATE to collide with the append-only
--     trigger.
--   * `payload` is JSONB (Prisma `Json` maps to JSONB by default) —
--     GIN-indexable, `jsonb_path_query`-able for "find me events where
--     field X changed."
--   * `ip` is `INET` (Postgres-native), `userAgent` is unbounded TEXT.
--   * 5 indexes pre-created at table birth (cheap when empty): per-
--     target feed, time-window scans, per-actor feed, per-action
--     filter, per-request correlation.

SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- CreateEnum
CREATE TYPE "EventAction" AS ENUM (
  'submission_created',
  'submission_updated',
  'submission_submitted',
  'submission_locked',
  'submission_unlocked',
  'submission_archived',
  'submission_unarchived',
  'submission_entries_reordered',
  'submission_entry_created',
  'submission_entry_finalized',
  'submission_entry_updated',
  'submission_entry_deleted',
  'submission_entry_accepted',
  'submission_entry_rejected',
  'submission_entry_video_received',
  'submission_entry_map_updated',
  'draft_entry_created',
  'draft_entry_discarded',
  'attachment_uploaded',
  'attachment_deleted',
  'user_created',
  'user_updated',
  'user_role_changed',
  'user_activated',
  'user_deactivated',
  'user_password_changed',
  'user_session_created',
  'user_session_ended',
  'truck_created',
  'truck_updated',
  'truck_activated',
  'truck_deactivated',
  'project_created',
  'project_updated',
  'service_token_created',
  'service_token_revoked',
  'settings_updated'
);

-- CreateEnum
CREATE TYPE "EventTargetType" AS ENUM (
  'submission',
  'submission_entry',
  'draft_entry',
  'attachment',
  'user',
  'truck',
  'project',
  'service_token',
  'settings'
);

-- CreateEnum
CREATE TYPE "EventActorSource" AS ENUM (
  'session',
  'service_token',
  'system'
);

-- CreateTable
CREATE TABLE "Event" (
  "id"             VARCHAR(64)        NOT NULL,
  "action"         "EventAction"      NOT NULL,
  "targetType"     "EventTargetType"  NOT NULL,
  "targetId"       INTEGER            NOT NULL,
  "actorSource"    "EventActorSource" NOT NULL,
  "actorUserId"    INTEGER,
  "actorTokenId"   INTEGER,
  "requestId"      VARCHAR(64),
  "ip"             INET,
  "userAgent"      TEXT,
  "payload"        JSONB              NOT NULL,
  "payloadVersion" INTEGER            NOT NULL DEFAULT 1,
  "recordedAt"     TIMESTAMP(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "Event_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Event_targetType_targetId_recordedAt_idx"
  ON "Event" ("targetType", "targetId", "recordedAt" DESC);

CREATE INDEX "Event_recordedAt_idx"
  ON "Event" ("recordedAt" DESC);

CREATE INDEX "Event_actorUserId_recordedAt_idx"
  ON "Event" ("actorUserId", "recordedAt" DESC);

CREATE INDEX "Event_action_recordedAt_idx"
  ON "Event" ("action", "recordedAt" DESC);

CREATE INDEX "Event_requestId_idx"
  ON "Event" ("requestId");

-- No foreign keys. All three polymorphic identifier columns —
-- `targetId`, `actorUserId`, `actorTokenId` — are plain integers; see
-- the `Event` model docblock for the full rationale. Short version:
-- (1) audit must survive deletion of anything it references;
-- (2) FK SET NULL would fire as an internal UPDATE the append-only
-- trigger refuses; (3) symmetry — the three columns share one shape
-- so the renderer batch-lookup follows one pattern across all of them.

-- Append-only enforcement. Event is the canonical historical record;
-- silent rewrites after the fact would corrupt the audit trail. A
-- BEFORE trigger that RAISEs is more portable than role-based
-- GRANT/REVOKE (the runtime role name varies across environments and
-- migrations themselves connect as the admin role).
--
-- INSERTs are unrestricted — the writer (recordEvent helper, sub-PR 3)
-- owns the payload shape. There are no FK constraints on this table
-- (see above), so no FK-cascade UPDATE/DELETE can collide with the
-- trigger. If a future migration needs to bulk-modify audit data (it
-- shouldn't — that's exactly what this trigger blocks), it can DROP
-- the trigger, perform the work, and re-CREATE — visible in the
-- migration and reviewable as such.
CREATE OR REPLACE FUNCTION prevent_event_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Event table is append-only — % not permitted', TG_OP
    USING ERRCODE = 'feature_not_supported';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER event_append_only
  BEFORE UPDATE OR DELETE ON "Event"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_event_mutation();
