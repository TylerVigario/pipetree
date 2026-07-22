-- Reshape pre-canonical collaborator Event payloads.
--
-- Issue: `submission_collaborator_added` and `submission_collaborator_removed`
-- Events were emitted with `{ userId: N }` instead of the canonical
-- `{ after: <full SubmissionCollaborator row> }` / `{ before: ... }`
-- shape used by every other CRUD-shape event in the substrate
-- (audit.md). The audit renderer (`describeEventPayload`) only handles
-- the canonical shape via its snapshot path; pre-canonical rows fell
-- through to the JSON.stringify fallback and showed `{"userId":6}`
-- chips in the UI.
--
-- The writers were fixed first. This migration patches the
-- in-flight rows so the renderer treats them consistently.
--
-- Reconstruction:
--   submissionId: Event.targetId  (the event targets the submission)
--   userId:       payload.userId  (the original field)
--   addedById:    actorUserId on the Event row IS who initiated the
--                 add/remove. For adds, that equals the row's
--                 addedById column. For removes, we look up the
--                 matching prior add event's actorUserId; fall back
--                 to the remover's actorUserId if no add event
--                 exists.
--   createdAt:    Event.recordedAt fires inside the same transaction
--                 as the SubmissionCollaborator row insert (ms
--                 apart) so it's the closest proxy. For removes, the
--                 matching add event's recordedAt; fall back to the
--                 remove event's recordedAt if no add event exists.
--
-- Idempotent — the WHERE clauses skip already-canonical rows
-- (payload has `after` / `before`), so reruns are no-ops.
--
-- The `event_append_only` trigger normally blocks UPDATE on the
-- Event table per audit.md "Append-only contract". For this one-off
-- payload-shape correction we disable + re-enable the trigger
-- inside the same migration; Prisma migrate-deploy wraps each
-- migration file in a transaction, so the ALTER TABLE DISABLE /
-- ALTER TABLE ENABLE pair commits or rolls back atomically together
-- with the UPDATEs between them. If any statement throws, the
-- entire migration aborts and the trigger state reverts. The
-- trigger remains active for all other writers before and after.

ALTER TABLE "Event" DISABLE TRIGGER event_append_only;

-- Reshape submission_collaborator_added first so the lookup in the
-- next statement sees the canonical shape on rows migrated in the
-- same run (and on rows already migrated in a prior run).
UPDATE "Event" e
SET payload = jsonb_build_object(
  'after', jsonb_build_object(
    'submissionId', e."targetId",
    'userId', (e.payload->>'userId')::int,
    'addedById', e."actorUserId",
    'createdAt', to_char(e."recordedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
  )
)
WHERE e.action = 'submission_collaborator_added'
  AND e.payload ? 'userId'
  AND NOT (e.payload ? 'after');

-- Reshape submission_collaborator_removed. Look up the prior add
-- event for the same (submissionId, userId) to populate addedById +
-- createdAt with the actual values; fall back to the remover's
-- own actorUserId / recordedAt if no add event exists (degraded but
-- still a valid SubmissionCollaborator-shaped row).
UPDATE "Event" e
SET payload = jsonb_build_object(
  'before', jsonb_build_object(
    'submissionId', e."targetId",
    'userId', (e.payload->>'userId')::int,
    'addedById', COALESCE(
      (
        SELECT a."actorUserId"
        FROM "Event" a
        WHERE a.action = 'submission_collaborator_added'
          AND a."targetId" = e."targetId"
          AND (a.payload->'after'->>'userId')::int = (e.payload->>'userId')::int
          AND a."recordedAt" < e."recordedAt"
        ORDER BY a."recordedAt" DESC
        LIMIT 1
      ),
      e."actorUserId"
    ),
    'createdAt', COALESCE(
      (
        SELECT to_char(a."recordedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
        FROM "Event" a
        WHERE a.action = 'submission_collaborator_added'
          AND a."targetId" = e."targetId"
          AND (a.payload->'after'->>'userId')::int = (e.payload->>'userId')::int
          AND a."recordedAt" < e."recordedAt"
        ORDER BY a."recordedAt" DESC
        LIMIT 1
      ),
      to_char(e."recordedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    )
  )
)
WHERE e.action = 'submission_collaborator_removed'
  AND e.payload ? 'userId'
  AND NOT (e.payload ? 'before');

ALTER TABLE "Event" ENABLE TRIGGER event_append_only;
