-- Drop the backfilled `evt_l_*` rows from the Event substrate.
--
-- Background: migration 20260524225831_backfill_legacy_audit_to_event_and_drop
-- one-shot-ingested every SubmissionAudit + EntryAudit row into Event,
-- prefixing the resulting id with `evt_l_s_<original_id>` (submission
-- side) or `evt_l_e_<original_id>` (entry side) so backfilled rows would
-- be distinguishable from post-cutover TypeIDs.
--
-- Those rows are shape-adapter holdouts: their payloads were never
-- validated against EventPayloadSchemas (the parser runs only on
-- recordEvent() writes; the backfill bypassed that path) and the legacy
-- diff shape doesn't match the canonical {before, after} envelope. The
-- reader copes via formatEventPayload's defensive fallbacks plus the
-- scalar-only relation skip, but the substrate carries the
-- divergence permanently. Per the "no shape adapters" stance the cleaner
-- move is to drop them entirely and treat the Event table as
-- post-cutover-only.
--
-- Operation: trigger off → DELETE → trigger back on. The append-only
-- trigger is the only mutation guard, so dropping it for the duration
-- of the migration is enough; no GRANT/REVOKE dance needed.

SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TRIGGER IF EXISTS event_append_only ON "Event";

-- starts_with() instead of LIKE 'evt_l_%' because `_` is the single-char
-- wildcard in LIKE; that pattern would accidentally match any canonical
-- TypeID whose 5th char is `l` (e.g. `evt_lXY...`). starts_with() does
-- a literal byte-prefix comparison.
DELETE FROM "Event" WHERE starts_with(id, 'evt_l_');

-- Recreate the trigger. DDL mirrors the original definition from
-- migration 20260524171346_create_event_table_foundation; the
-- prevent_event_mutation() function itself is unchanged so CREATE OR
-- REPLACE there isn't necessary here.
CREATE TRIGGER event_append_only
  BEFORE UPDATE OR DELETE ON "Event"
  FOR EACH ROW
  EXECUTE FUNCTION prevent_event_mutation();
