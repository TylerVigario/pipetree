---
implementedBy:
  - prisma/schema.prisma (Event model + EventAction/EventTargetType/EventActorSource enums)
  - prisma/migrations/20260524171346_create_event_table_foundation/migration.sql
stability: in-progress
---

# Audit Platform

Spec for the canonical audit log — the append-only `Event` table
that records every state change in the system. Replaces the legacy
`SubmissionAudit` + `EntryAudit` pair (sub-PR 6 of the audit
overhaul series retires them).

**This doc is a stub** — sub-PR 1 of the overhaul lands the table
and this document; subsequent sub-PRs fill in the writer + reader
contracts, the per-action payload schemas, and the operator-facing
audit UI.

## Rules

1. **Append-only at the DB layer.** The `Event` table has a
   `BEFORE UPDATE OR DELETE` trigger that raises
   `feature_not_supported`. The historical record cannot be
   silently rewritten. The trigger is portable across roles —
   migrations connect as admin, runtime app connects as the
   env-specific app role, and both refuse mutations equally.

2. **No foreign keys, ever.** All three polymorphic identifier
   columns — `Event.targetId`, `Event.actorUserId`,
   `Event.actorTokenId` — are plain integers. Three reasons:

   - The audit row survives the deletion of anything it
     references. A `submission_entry_deleted` event's `payload`
     snapshot is the only surviving record of the deleted entry,
     and that record is permanent. (Stored action values are
     underscore-separated — `submission_entry_deleted`; the
     display label is the dotted form — `submission_entry.deleted`
     — via the label map landed in sub-PR 3.)
   - FK constraints with `SET NULL` would fire as internal
     UPDATEs that the append-only trigger refuses. FK with `NO
     ACTION` would forbid hard-deletion entirely. No FK
     sidesteps both.
   - Symmetry — the three columns share one shape so the
     renderer batch-lookup follows one pattern across all of them.

3. **Survives parent-entity deletion.** Combined with rule 2, the
   `Event` table is the system's permanent record of "what
   happened to the thing that no longer exists." This is what
   makes the soft-delete redesign (sub-PR 7) possible:
   `SubmissionEntry.deletedAt` goes away, hard-delete becomes
   the canonical action, and the deletion event's payload
   snapshot is the durable record.

4. **No render-time denormalization.** Actor display resolves
   from current `User` / `ServiceToken` state at read time via
   a manual batch lookup in the audit page. Fallback when the
   referenced row is gone: `"Deleted user #<id>"` or `"Deleted
   token #<id>"` — id stays visible for forensics.

   This deviates from the canonical research pattern (Stripe /
   GitHub denormalize actor name at write time) because pipetree
   is an internal tool — the audit reader has access to current
   user state, and users don't hard-delete (`User.active = false`
   is the pattern). The denormalization tax would be paid every
   write to defend against a case that never fires; instead,
   the rare fallback is rendered at read time.

## Event shape

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `VARCHAR(64)` | TypeID-prefixed: `evt_01h2xc...`. K-sortable (UUIDv7 under the prefix); prefix-visible in logs. Generated app-side by the `recordEvent` helper (sub-PR 3). |
| `action` | `EventAction` enum | Dotted-namespace at the display layer (`submission.locked`); underscore-separated stored value (`submission_locked`). 37 values across 9 entity scopes. |
| `targetType` | `EventTargetType` enum | The kind of entity this event targets. 9 values. |
| `targetId` | `INTEGER` | Plain integer (no FK). The id of the targeted row at event time. |
| `actorSource` | `EventActorSource` enum | `session` / `service_token` / `system`. |
| `actorUserId` | `INTEGER NULL` | Plain integer. Null when `actorSource = system`. |
| `actorTokenId` | `INTEGER NULL` | Plain integer. Populated only when `actorSource = service_token`. |
| `requestId` | `VARCHAR(64) NULL` | TypeID-prefixed: `req_01h...`. Shared across all events from one HTTP request — the Next.js proxy in `src/proxy.ts` stamps the inbound request headers; `getRequestContext` reads them via `next/headers`. Null for non-request actors. |
| `ip` | `INET NULL` | Captured at the HTTP edge. Null for non-request actors. |
| `userAgent` | `TEXT NULL` | Captured at the HTTP edge. Null for non-request actors. |
| `payload` | `JSONB` | Action-specific payload — see below. |
| `payloadVersion` | `INTEGER` | Starts at 1. Bumps when an action's payload shape evolves; readers branch on `(action, payloadVersion)`. |
| `recordedAt` | `TIMESTAMP(3)` | Server-side timestamp at insert. No `occurred_at` split today (pipetree doesn't accept client-supplied event timestamps). |

## Payload conventions

Uniform `{ before, after }` shape across the CRUD family — Supabase
`supa_audit` pattern. Readers branch on field presence; one access
shape across the row-state actions.

| Action family | Payload shape |
| --- | --- |
| `*_created` | `{ after: <full row at create time> }` |
| `*_updated` | `{ before: <full row>, after: <full row> }` |
| `*_deleted` | `{ before: <full row at delete time> }` — this is the deletion log |
| Lifecycle (`*_locked`, `*_archived`, etc.) | `{}` — the action name carries the meaning |
| State-machine transitions (`*_accepted`, `*_video_received`, etc.) | Action-specific shape — often `{ before, after, notes }` or just `{ notes }`; per-action Zod schema in sub-PR 3 |

Full per-action payload Zod schemas land in sub-PR 3 alongside the
`recordEvent()` helper.

## Indexes

Five indexes pre-created at table birth (cheap when empty):

- `(targetType, targetId, recordedAt DESC)` — per-entity feed: "all events on this submission_entry, newest first."
- `(recordedAt DESC)` — time-window scans (admin global audit page with date filter).
- `(actorUserId, recordedAt DESC)` — per-user feed: "what has this user done lately."
- `(action, recordedAt DESC)` — per-action filter: "show me every `submission_entry_deleted` event."
- `(requestId)` — per-request correlation: "expand all events from this one click."

## What's NOT in this audit

- **Cryptographic hash chains / WORM storage** — HIPAA/SOX/SEC theater for an internal CCTV ops tool. Append-only GRANTs + DB backups satisfy the "legal disputes" use case.
- **Separate audit DB / cold-tier S3 archive** — kicks in around millions of events/day. Out of scope.
- **CDC / Debezium / outbox pattern** — useful when audit must publish to Kafka. Same-transaction Prisma write gives us consistency for free.
- **Event sourcing** — major architectural commitment; pipetree is state-first, not event-first.

## Series

The audit overhaul ships through the `integration/audit-overhaul`
multi-PR series; this doc is the landing page for the contract.
Each sub-PR extends this doc with the new layer it lands.

| Sub-PR | Layer |
| --- | --- |
| 1 | `Event` table foundation + this doc stub |
| 2 | Request-id stamping inside `src/proxy.ts` + `getRequestContext()` reader (reads `x-request-id` / `x-forwarded-for` / `user-agent` via `next/headers`) |
| 3 | `recordEvent({ ... })` helper + context helpers + `EventActionLabel` map |
| 4 | Per-action Zod payload schemas (`payload-schemas.ts`) + submission-lifecycle writer cutover (lock / unlock / archive / unarchive / submit — 5 sites) |
| 5 | Entry POST writer cutover (creates — 20 sites) + `submission_entry_created` schema |
| 6 | Entry PATCH+DELETE writer cutover (updates + deletes — 40 sites) + `submission_entry_updated` / `submission_entry_deleted` schemas |
| 7 | PM / attachment / tap / misc writer cutover (8 sites) + state-machine schemas (`accepted`, `rejected`, `video_received`, `map_updated`, `entries_reordered`) + reused CRUD schemas (`submission_updated`, `attachment_uploaded`, `attachment_deleted`) |
| 8 | Switch every reader to query `Event` (3 sites: per-submission history sidebar, admin audit page, address-detail activity feed) — replaces `getSubmissionHistory` with `getSubmissionEventHistory`, adds `EventActionStyle` map, adds `formatEventPayload` formatter that handles the `{after}` / `{before,after}` / `{before}` / `{}` / state-machine envelope shapes. Tightens `recordEvent`'s signature: `action` is constrained to `RecordableAction = keyof typeof EventPayloadSchemas`, `payload` is typed via `EventPayload<A>`, and the schema is invoked at runtime (`schema.parse(payload)`) before insert — invalid payloads fail at the writer's call site instead of silently landing in JSONB. |
| 9 | Backfill `SubmissionAudit` + `EntryAudit` → `Event` via SQL migration; drop the legacy tables, drop the `AuditAction` + `AuditSource` enums, drop `src/lib/audit.ts` + `src/lib/audit-format.ts`, drop the `AuditActionLabel`/`Style`/`Meta` maps in `enum-metadata.ts`. Convert the `lock-overdue` cron's read + write to `Event` (last remaining legacy writer). (Backfilled rows were later dropped in migration `20260524235411_drop_backfilled_legacy_audit_rows` — substrate is post-cutover-only.) |
| 10 | Drop `SubmissionEntry.deletedAt`. The 20 entry-type DELETE handlers switch from soft-delete (`update({ deletedAt })`) to hard-delete (`delete()`) inside a tx with the deletion-event recording — `recordEvent` + `tx.submissionEntry.delete()` commit atomically so either both land or neither (no orphan event without the entry, no entry-gone without an audit row). Prisma `onDelete: Cascade` on typed children + MainlineTap + BranchTap + Attachment relations cleans up dependents. Every `where: { ..., deletedAt: null }` filter across pages, API routes, and library code (60+ sites) is removed. The /api/submissions/{id}/changes delta endpoint switches its entry-deletion query from `submissionEntry.deletedAt > since` to `Event.findMany` for `submission_entry_deleted` events with `payload.before.entry.submissionId = <id>` (the typed-child snapshot nests the base SubmissionEntry under `entry`) and `recordedAt > since`. |
| 11 | **Closing** — `integration/audit-overhaul` → `main` |
