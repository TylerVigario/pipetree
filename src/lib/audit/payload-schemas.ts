/**
 * Per-action payload Zod schemas for the audit `Event` table.
 *
 * Each entry in `EventPayloadSchemas` declares the canonical payload
 * shape for one `EventAction` value, per the conventions in
 * docs/platform/audit.md:
 *
 *   `*_created`  → `{ after: <full row at create time> }`
 *   `*_updated`  → `{ before: <full row>, after: <full row> }`
 *   `*_deleted`  → `{ before: <full row at delete time> }`
 *   Lifecycle    → `{}` (action name carries the meaning)
 *   State-machine→ action-specific
 *
 * **Schemas are NOT wired to runtime validation yet.** `recordEvent`
 * currently takes `payload: Prisma.InputJsonValue` without consulting
 * this map. The schemas serve two purposes today:
 *   1. Documentation — canonical contract per action, source of
 *      truth for the audit reader UI to render against.
 *   2. Compile-time type inference via `EventPayload<A>` — when a
 *      writer constructs the payload, TS can check the shape against
 *      the inferred type if the caller annotates it (sub-PR 4
 *      callsites do this; sub-PR 8 will tighten `recordEvent`'s
 *      signature to require it).
 * Runtime `schema.parse(payload)` happens in sub-PR 8.
 *
 * **Partial map by design.** Entries land in the same sub-PR as the
 * writer they govern — sub-PR 4 covers submission lifecycle, sub-PRs
 * 5/6/7 cover CRUD / PM-action / misc writers, sub-PR 8 (post-cutover)
 * tightens `recordEvent`'s signature to require an entry for every
 * action. Actions without an entry today pass an unvalidated
 * `Prisma.InputJsonValue` payload; refining the shape is each
 * converting writer's job.
 *
 * **All schemas are `.strict()` at the envelope.** Lifecycle is
 * `z.object({}).strict()`; the `CreatedPayload` / `UpdatedPayload` /
 * `DeletedPayload` helpers wrap their row schema in `.strict()`
 * envelopes too. Without `.strict()`, Zod's default `unknownKeys:
 * "strip"` would silently drop writer-side typos (e.g.
 * `payload: { aftre: row }` instead of `{ after: row }`) — and
 * silent-drop is the antithesis of an audit log.
 *
 * **Row snapshots are typed loosely.** The shape-builder helpers
 * wrap a row-schema parameter; current callsites pass `z.unknown()`
 * (snapshot of the full Prisma row, structure not re-validated at
 * the audit layer since Prisma types it already). Tightening to
 * per-entity row schemas is a future option but doubles type
 * maintenance — Zod model + Prisma model would have to move
 * together. Tracked as a future sweep, not blocking sub-PR 4.
 */

import { z } from "zod";
import { EventAction, QcStatus } from "@/lib/enum-metadata";

// ============================================================================
// Shape builders
// ============================================================================

/** Lifecycle payload — the action name carries the meaning, so the
 *  payload is strictly empty. `.strict()` ensures unknown fields are
 *  rejected at parse time (catches drift if a writer accidentally
 *  passes data through). */
export const LifecyclePayload = z.object({}).strict();

/** `*_created` action payload: `{ after: <full row at create time> }`.
 *  `rowSchema` is the Zod shape for the snapshot; `z.unknown()` is
 *  fine when the Prisma type already governs it. `.strict()` rejects
 *  any envelope-level field other than `after` so a writer typo
 *  (`aftre`, `created`, etc.) surfaces loudly instead of silently
 *  dropping data — same posture as `LifecyclePayload`. */
export function CreatedPayload<T extends z.ZodTypeAny>(rowSchema: T) {
  return z.object({ after: rowSchema }).strict();
}

/** `*_updated` action payload: `{ before, after }` — Supabase pattern.
 *  Readers compute diffs at render time. `.strict()` rejects extra
 *  envelope fields (see CreatedPayload). */
export function UpdatedPayload<T extends z.ZodTypeAny>(rowSchema: T) {
  return z.object({ before: rowSchema, after: rowSchema }).strict();
}

/** `*_deleted` action payload: `{ before: <full row at delete time> }`.
 *  This is the deletion log — the snapshot is the only surviving
 *  record of the deleted row once sub-PR 10 lands the hard-delete
 *  redesign. `.strict()` rejects extra envelope fields. */
export function DeletedPayload<T extends z.ZodTypeAny>(rowSchema: T) {
  return z.object({ before: rowSchema }).strict();
}

// ============================================================================
// Per-action schemas — only converted-writer actions today
// ============================================================================

/**
 * Per-action canonical payload schema. Partial — see module docblock
 * for the staged-rollout rationale. Sub-PR 8 fills the gaps and
 * tightens `recordEvent` to require an entry per action.
 *
 * `satisfies Partial<Record<EventAction, z.ZodTypeAny>>` enforces
 * each entry's KEY is a valid EventAction at compile time; missing
 * entries are allowed (Partial) and unintended duplicates are
 * impossible (object literal).
 */
export const EventPayloadSchemas = {
  // -------------------------------------------------------------------
  // Submission lifecycle — converted in sub-PR 4
  // -------------------------------------------------------------------
  [EventAction.submission_submitted]: LifecyclePayload,
  [EventAction.submission_locked]: LifecyclePayload,
  [EventAction.submission_unlocked]: LifecyclePayload,
  [EventAction.submission_archived]: LifecyclePayload,
  [EventAction.submission_unarchived]: LifecyclePayload,

  // -------------------------------------------------------------------
  // Submission-entry CRUD creates — converted in sub-PR 5
  // -------------------------------------------------------------------
  // One action across all 20 entry types; the `after` snapshot is
  // the typed entry's full read shape (base + typed child + relations
  // per the per-type readInclude). Row schema is `z.unknown()` — the
  // Prisma type at the writer's callsite already governs the shape,
  // and the audit-layer doesn't re-validate it (see module docblock).
  [EventAction.submission_entry_created]: CreatedPayload(z.unknown()),

  // -------------------------------------------------------------------
  // Submission-entry CRUD updates + deletes — converted in sub-PR 6
  // -------------------------------------------------------------------
  // Updates carry { before, after } full typed-entry snapshots —
  // readers compute diffs at render time (Supabase pattern).
  // Deletes carry { before } only — this IS the deletion log;
  // post-sub-PR-10 hard-delete redesign, the snapshot is the only
  // surviving record of the deleted entry.
  [EventAction.submission_entry_updated]: UpdatedPayload(z.unknown()),
  [EventAction.submission_entry_deleted]: DeletedPayload(z.unknown()),

  // -------------------------------------------------------------------
  // Sub-PR 7 — submission edits, reorder, attachments, PM state-machine
  // -------------------------------------------------------------------
  // CRUD-shape ones reuse the helpers; state-machine ones (PM actions,
  // reorder) carry action-specific payloads documenting the transition.
  [EventAction.submission_created]: CreatedPayload(z.unknown()),
  [EventAction.submission_updated]: UpdatedPayload(z.unknown()),
  [EventAction.attachment_uploaded]: CreatedPayload(z.unknown()),
  [EventAction.attachment_deleted]: DeletedPayload(z.unknown()),

  // -------------------------------------------------------------------
  // Project CRUD — coverage parity with entries/submissions.
  // -------------------------------------------------------------------
  // Full-row snapshots; `z.unknown()` row per this module's snapshot
  // posture (the Prisma type at the writer's callsite governs the shape;
  // the audit layer doesn't re-validate). Wiring these into the routes
  // lets `/api/projects` create + PATCH be recorded — the "verify" that
  // makes granting operators project-edit access safe.
  [EventAction.project_created]: CreatedPayload(z.unknown()),
  [EventAction.project_updated]: UpdatedPayload(z.unknown()),

  /** Entry reorder — operator drag-drops the entry list. Payload
   *  carries both order lists (id → sortOrder) so a reader can show
   *  what moved. `.strict()` keeps the envelope honest. id is a
   *  positive int (PK); sortOrder is a non-negative int (DB column
   *  type matches). */
  [EventAction.submission_entries_reordered]: z
    .object({
      before: z.array(
        z
          .object({ id: z.number().int().positive(), sortOrder: z.number().int().nonnegative() })
          .strict(),
      ),
      after: z.array(
        z
          .object({ id: z.number().int().positive(), sortOrder: z.number().int().nonnegative() })
          .strict(),
      ),
    })
    .strict(),

  /** PM Accept — flips an inspection entry's qcStatus to `accepted`.
   *  `previousQcStatus` captures what was there before (null /
   *  questionable / rejected); notes are optional PM context.
   *  `nativeEnum(QcStatus)` matches the column type — writers
   *  construct it from `QcStatus` already; the schema tracks. */
  [EventAction.submission_entry_accepted]: z
    .object({
      previousQcStatus: z.nativeEnum(QcStatus).nullable(),
      notes: z.string().nullable().optional(),
    })
    .strict(),

  /** PM Reject — mirrors `accepted`. */
  [EventAction.submission_entry_rejected]: z
    .object({
      previousQcStatus: z.nativeEnum(QcStatus).nullable(),
      notes: z.string().nullable().optional(),
    })
    .strict(),

  /** PM video-received marker — `completed: true` when the PM
   *  confirms the video file landed; `false` when un-marking. Two
   *  states in one action because the legacy `verification_step`
   *  audit recorded both transitions under one action name; matching
   *  legacy keeps the audit-history surface stable. */
  [EventAction.submission_entry_video_received]: z.object({ completed: z.boolean() }).strict(),

  /** PM map-updated marker — mirrors `video_received`. */
  [EventAction.submission_entry_map_updated]: z.object({ completed: z.boolean() }).strict(),

  /** Collaborator added — owner (or PM+) adds an operator with edit
   *  access to a submission. Canonical `*_added`/`*_created` shape
   *  per audit.md: `{ after: <full SubmissionCollaborator row at
   *  create time> }`. The renderer's `LOOKUP_FIELDS` map resolves
   *  `userId` to a display name via the `users` lookup; initiator is
   *  on the Event row's `actorUserId` (separate from `addedById` on
   *  the row, which mirrors actor at the time of the write). */
  [EventAction.submission_collaborator_added]: z
    .object({
      after: z
        .object({
          submissionId: z.number().int().positive(),
          userId: z.number().int().positive(),
          addedById: z.number().int().positive(),
          createdAt: z.union([z.string(), z.date()]),
        })
        .strict(),
    })
    .strict(),

  /** Collaborator removed — mirrors `added` but canonical `*_removed`
   *  shape is `{ before: <full row at delete time> }`. A collaborator
   *  self-removing has `before.userId === actorUserId`. */
  [EventAction.submission_collaborator_removed]: z
    .object({
      before: z
        .object({
          submissionId: z.number().int().positive(),
          userId: z.number().int().positive(),
          addedById: z.number().int().positive(),
          createdAt: z.union([z.string(), z.date()]),
        })
        .strict(),
    })
    .strict(),

  // -------------------------------------------------------------------
  // Share links — public capability URLs (docs/platform/share-links.md)
  // -------------------------------------------------------------------
  /** Share link minted — canonical create shape `{ after: <ShareLink
   *  row WITHOUT tokenHash> }`. The credential (raw or hashed) never
   *  enters the audit stream; the payload documents scope + expiry,
   *  not the secret. Writers strip the hash before recording. */
  [EventAction.share_link_created]: CreatedPayload(z.unknown()),

  /** Share link revoked — `{ before, after }` of the sanitized row;
   *  the diff shows `revokedAt` flipping non-null. */
  [EventAction.share_link_revoked]: UpdatedPayload(z.unknown()),
} as const satisfies Partial<Record<EventAction, z.ZodTypeAny>>;

/** Inferred TypeScript type for an action's payload. `never` when the
 *  action has no schema entry yet — sub-PRs 5/6/7 fill in as their
 *  writers convert. */
export type EventPayload<A extends EventAction> = A extends keyof typeof EventPayloadSchemas
  ? z.infer<(typeof EventPayloadSchemas)[A]>
  : never;
