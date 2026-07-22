-- Backfill legacy SubmissionAudit + EntryAudit rows into Event, then
-- drop the legacy tables + enums. Sub-PR 9 of the audit overhaul —
-- the cutover point where pre-cutover history becomes queryable via
-- the new readers (sub-PR 8) and the duplicate write path retires.
--
-- Order:
--   1. Define a session-local `try_parse_jsonb(text)` helper that returns
--      `{}::jsonb` on parse failure (instead of raising). Legacy diff
--      values were written by `JSON.stringify(diff)` and should be valid
--      JSON, but defensive coding keeps a single malformed row from
--      aborting the whole backfill.
--   2. INSERT INTO Event SELECT FROM legacy tables with per-row action
--      mapping. Two passes — one per source table.
--   3. DROP TABLE EntryAudit, SubmissionAudit (order doesn't matter for
--      FK reasons — neither has incoming refs — done in alphabetical
--      reverse for symmetry with the backfill order above).
--   4. DROP TYPE AuditAction, AuditSource (both tables release them).
--
-- The Event append-only trigger doesn't need to be touched — it only
-- fires on UPDATE/DELETE, not INSERT, so the backfill INSERTs pass
-- through unimpeded.
--
-- Mapping rationale per legacy AuditAction value lives in audit.md
-- "Sub-PR 9 backfill mapping" section. Lossy edges:
--   - `file_uploaded` / `file_deleted` legacy rows do NOT become
--     `attachment_uploaded` / `attachment_deleted` Event rows because
--     the legacy rows targeted submission or submission_entry, not the
--     attachment. Mapping them to attachment-targeted actions would
--     require attachmentId in payload (legacy diff doesn't always
--     carry it). Instead they become `submission_updated` /
--     `submission_entry_updated` with the original diff preserved in
--     payload — file metadata stays visible, just under a generic
--     update event.
--   - `reopened` becomes `submission_unlocked` (semantically the same
--     thing — re-opening a finalized submission is an unlock).
--   - `qc_reviewed` and `verification_step` branch on diff content
--     to pick the right specific EventAction (accepted/rejected,
--     video_received/map_updated). Rows whose diff doesn't parse
--     cleanly fall through to the generic `*_updated` action.
--   - `auto_locked` → `submission_locked` (the system actor in
--     actorSource carries the auto-vs-manual signal; cron + manual
--     locks use the same action post-cutover).

SET lock_timeout = '5s';
SET statement_timeout = '300s';

-- ============================================================================
-- 0. Safe-parse JSONB helper
-- ============================================================================
--
-- The legacy auditSubmission / auditEntry helpers wrote
-- JSON.stringify(diff) into TEXT columns, so every row SHOULD have
-- valid JSON. But a single malformed legacy row would abort the whole
-- backfill if we cast `text::jsonb` directly — Postgres raises on
-- parse failure, and COALESCE doesn't catch cast exceptions (the
-- exception happens before the result reaches COALESCE).
--
-- Wrap the cast in a PL/pgSQL exception block so any parse failure
-- yields `{}::jsonb` instead. Function is session-local (`pg_temp`)
-- so it disappears when this migration's connection closes — no
-- DROP FUNCTION cleanup needed.
CREATE OR REPLACE FUNCTION pg_temp.try_parse_jsonb(input text) RETURNS jsonb AS $$
BEGIN
  IF input IS NULL OR input = '' THEN
    RETURN '{}'::jsonb;
  END IF;
  RETURN input::jsonb;
EXCEPTION WHEN OTHERS THEN
  RETURN '{}'::jsonb;
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- ============================================================================
-- 1. Backfill SubmissionAudit → Event
-- ============================================================================
--
-- targetType = submission, targetId = submissionId. Legacy row id
-- preserved in Event.id as `evt_l_s_<id>` so backfilled rows are
-- distinguishable from post-cutover TypeIDs (`evt_<26 base32>`) and
-- traceable back to the originating audit row. K-sortability is
-- replaced by ordering on recordedAt — every reader sorts that way.
INSERT INTO "Event" (
  id, action, "targetType", "targetId",
  "actorSource", "actorUserId", "actorTokenId",
  "requestId", ip, "userAgent",
  payload, "payloadVersion", "recordedAt"
)
SELECT
  'evt_l_s_' || sa.id::text,
  CASE sa.action
    WHEN 'submitted'         THEN 'submission_submitted'::"EventAction"
    WHEN 'locked'            THEN 'submission_locked'::"EventAction"
    WHEN 'unlocked'          THEN 'submission_unlocked'::"EventAction"
    WHEN 'auto_locked'       THEN 'submission_locked'::"EventAction"
    WHEN 'archived'          THEN 'submission_archived'::"EventAction"
    WHEN 'unarchived'        THEN 'submission_unarchived'::"EventAction"
    WHEN 'reopened'          THEN 'submission_unlocked'::"EventAction"
    WHEN 'reordered'         THEN 'submission_entries_reordered'::"EventAction"
    WHEN 'created'           THEN 'submission_created'::"EventAction"
    -- file_uploaded / file_deleted legacy rows stay submission-targeted
    -- (see header comment); preserve payload, use generic update action.
    WHEN 'file_uploaded'     THEN 'submission_updated'::"EventAction"
    WHEN 'file_deleted'      THEN 'submission_updated'::"EventAction"
    -- updated + any entry-shaped action accidentally landed on submission
    -- side: fall through to submission_updated. payload still has the
    -- legacy diff.
    ELSE                          'submission_updated'::"EventAction"
  END,
  'submission'::"EventTargetType",
  sa."submissionId",
  CASE sa.source
    WHEN 'session'       THEN 'session'::"EventActorSource"
    WHEN 'service_token' THEN 'service_token'::"EventActorSource"
    WHEN 'system'        THEN 'system'::"EventActorSource"
  END,
  sa."userId",
  sa."tokenId",
  NULL, NULL, NULL,  -- legacy never captured requestId / ip / userAgent
  -- diff is TEXT JSON (per the legacy auditSubmission helper).
  -- try_parse_jsonb handles NULL, empty, AND parse failures uniformly
  -- — all three yield {}::jsonb so payload is non-NULL per the Event
  -- schema invariant.
  pg_temp.try_parse_jsonb(sa.diff),
  1,
  sa."createdAt"
FROM "SubmissionAudit" sa;

-- ============================================================================
-- 2. Backfill EntryAudit → Event
-- ============================================================================
--
-- targetType = submission_entry, targetId = entryId. Same id-prefix
-- discipline as the submission side, with `e` instead of `s` for
-- traceability (`evt_l_e_<id>`).
--
-- Two action mappings branch on the legacy `changes` JSON:
--   - qc_reviewed: changes.qcStatus.to ∈ {accepted, rejected, ...}
--   - verification_step: changes.step ∈ {videoReceived, mapUpdated}
--
-- Pre-parse via the safe helper in a CTE so the cast happens once per
-- row (not three times: action-branch + payload). A row that doesn't
-- parse becomes `{}::jsonb`, which means the branch conditions all
-- return null/missing and the action falls through to the generic
-- `submission_entry_updated`.
WITH parsed AS (
  SELECT
    ea.id,
    ea.action,
    ea.source,
    ea."entryId",
    ea."userId",
    ea."tokenId",
    ea."createdAt",
    pg_temp.try_parse_jsonb(ea.changes) AS changes_jsonb
  FROM "EntryAudit" ea
)
INSERT INTO "Event" (
  id, action, "targetType", "targetId",
  "actorSource", "actorUserId", "actorTokenId",
  "requestId", ip, "userAgent",
  payload, "payloadVersion", "recordedAt"
)
SELECT
  'evt_l_e_' || p.id::text,
  CASE
    WHEN p.action = 'created'    THEN 'submission_entry_created'::"EventAction"
    WHEN p.action = 'finalized'  THEN 'submission_entry_finalized'::"EventAction"
    WHEN p.action = 'deleted'    THEN 'submission_entry_deleted'::"EventAction"
    WHEN p.action = 'qc_reviewed' AND (p.changes_jsonb -> 'qcStatus' ->> 'to') = 'accepted'
      THEN 'submission_entry_accepted'::"EventAction"
    WHEN p.action = 'qc_reviewed' AND (p.changes_jsonb -> 'qcStatus' ->> 'to') = 'rejected'
      THEN 'submission_entry_rejected'::"EventAction"
    WHEN p.action = 'verification_step' AND (p.changes_jsonb ->> 'step') = 'videoReceived'
      THEN 'submission_entry_video_received'::"EventAction"
    WHEN p.action = 'verification_step' AND (p.changes_jsonb ->> 'step') = 'mapUpdated'
      THEN 'submission_entry_map_updated'::"EventAction"
    -- file_uploaded / file_deleted legacy rows stay entry-targeted (see
    -- header comment); preserve payload, use generic update action.
    WHEN p.action = 'file_uploaded' THEN 'submission_entry_updated'::"EventAction"
    WHEN p.action = 'file_deleted'  THEN 'submission_entry_updated'::"EventAction"
    -- edited, updated, qc_reviewed-without-clear-status, and anything
    -- else fall through to the generic update action. payload retains
    -- the legacy changes.
    ELSE                          'submission_entry_updated'::"EventAction"
  END,
  'submission_entry'::"EventTargetType",
  p."entryId",
  CASE p.source
    WHEN 'session'       THEN 'session'::"EventActorSource"
    WHEN 'service_token' THEN 'service_token'::"EventActorSource"
    WHEN 'system'        THEN 'system'::"EventActorSource"
  END,
  p."userId",
  p."tokenId",
  NULL, NULL, NULL,
  p.changes_jsonb,
  1,
  p."createdAt"
FROM parsed p;

-- ============================================================================
-- 3. Drop legacy tables + enums
-- ============================================================================
--
-- Drop tables FIRST (they reference the enums), then drop the enums.
-- EntryAudit and SubmissionAudit have no incoming FK refs (the User /
-- ServiceToken / Submission / SubmissionEntry relations are outgoing
-- from the audit tables, not incoming). Order between the two doesn't
-- matter for FK reasons; do EntryAudit first for symmetry with the
-- backfill order above (entries-after-submissions reads naturally as
-- a "drop in reverse" sequence).

DROP TABLE "EntryAudit";
DROP TABLE "SubmissionAudit";

DROP TYPE "AuditAction";
DROP TYPE "AuditSource";
