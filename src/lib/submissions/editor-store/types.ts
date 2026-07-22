/**
 * Submission editor state — types. See
 * `docs/architecture/submission-editor-state.md` for the full design.
 *
 * `SubmissionState` is the single source of truth for one mounted
 * submission editor. `SubmissionAction` is the discriminated union of
 * mutations that flow through the reducer. The store is built in
 * `./store.ts`.
 */

import type { LoadedEntry } from "@/lib/submissions/entries/load";
import type { DraftEntry, DraftAttachment } from "@/lib/submissions/draft-types";
import type { SubmissionAttachment } from "@/app/(dashboard)/submissions/[id]/attachments-step";
import type { EntryFormState } from "@/app/(dashboard)/submissions/[id]/entry-form";
import type { EntryType } from "@/lib/enum-metadata";
import type { FieldConflict, Patches } from "@/lib/submissions/patches";

/** Any-scope attachment row, as carried by the wire. submissionId is
 *  always set; entryId XOR draftId distinguishes scope (both null →
 *  submission-scope). */
export type AnyAttachment = SubmissionAttachment | DraftAttachment;

/** Normalized scope descriptor used by the attachment write actions
 *  and selectors. */
export type AttachmentScope =
  { kind: "submission" } | { kind: "entry"; entryId: number } | { kind: "draft"; draftId: number };

export type ActiveConflict =
  | {
      source: "draft";
      draftId: number;
      conflicts: FieldConflict[];
      pendingPatches: Patches;
      serverCurrent: Record<string, unknown>;
    }
  | {
      source: "entry";
      entryId: number;
      entryType: EntryType;
      conflicts: FieldConflict[];
      pendingPatches: Patches;
      serverCurrent: Record<string, unknown>;
    };

/** Full state shape. Mirrors `submission-editor.tsx`'s top-level
 *  useState slots, consolidated. */
export interface SubmissionState {
  // Server-mirrored.
  entries: LoadedEntry[];
  drafts: DraftEntry[];
  attachments: SubmissionAttachment[];

  // Active edit session.
  step: "entries" | "attachments" | "history";
  editingEntryId: number | null;
  draftEntryId: number | null;
  addingType: EntryType | null;
  addingInitial: EntryFormState | null;
  /** Bumped when the conflict modal needs to force-remount the form
   *  (its internal useState(initial) is overwritten by replacing the
   *  React key). */
  addingFormVersion: number;

  // Transport / sync. `live` = SSE stream connected and delivering
  // deltas; `polling` = SSE down, 10s polling-fallback fetches
  // succeeding; `paused` = tab hidden or offline; `error` = last
  // `/changes` fetch failed. See docs/platform/realtime.md "Client
  // side / Indicator".
  transportStatus: "live" | "polling" | "paused" | "error";
  /** ISO timestamp passed back as `since` on the next delta fetch.
   *  Bootstrap value is the initial-render timestamp. */
  lastChangesSince: string;

  // Activity surfacing — additive-change cues from
  // `multi-device-editing.md` § "UX surfacing for adds".
  recentlyArrivedEntryIds: Set<number>;
  seenEntryIds: Set<number>;
  arrivalToast: number | null;

  /** Provenance ledger for carryforward: ids of entries that
   *  arrived via the change-stream merge rather than a local action.
   *  Same fold-in condition as the arrival glow (upserted id not
   *  previously in local state) but DURABLE — glows drain after their
   *  2.5s cue; this set only shrinks when a local action proves
   *  authorship (`draftFinalized` / `entryEdited` un-mark — closing
   *  the race where a poll echoes this device's own just-created
   *  entry before its POST response dispatches) or the entry is
   *  deleted. Carryforward walks `entries` EXCLUDING these, so a
   *  colleague's synced-in entry can never pre-fill this operator's
   *  next entry. Seeded from sessionStorage so the exclusion survives
   *  a same-tab reload; a fresh device/tab starts empty (server-side
   *  creator attribution would be needed to do better — entries
   *  deliberately carry no creator column, per the audit-log rule). */
  remoteEntryIds: Set<number>;

  // Cross-cut.
  activeConflict: ActiveConflict | null;
  error: string | null;

  // Optimistic-deletion tombstones. A row removed locally is suppressed
  // from merge re-injection until the server stream CONFIRMS the removal
  // (its id appears in the `changesMerged` `deleted` channel for that scope:
  // entries via `submission_entry_deleted` events, drafts via `removedAt`,
  // submission attachments via `attachment_deleted` events). Cleared by that
  // causal signal — never on a timer/poll-cadence — so an overlapping older
  // fetch that carries the row in `upserted` is filtered but cannot
  // prematurely clear it. Single source of truth: the `cancelled*Ids` refs are
  // gone; the hooks read this via `store.getState()`.
  pendingDeletions: {
    entries: Set<number>;
    drafts: Set<number>;
    attachments: Set<number>;
  };
}

/** Discriminated union — every mutation in the editor surface is one
 *  of these. */
export type SubmissionAction =
  // ── Transport / sync ────────────────────────────────────────────
  | {
      type: "changesMerged";
      entries: { upserted: LoadedEntry[]; deleted: number[] };
      drafts: { upserted: DraftEntry[]; deleted: number[] };
      attachments: { upserted: SubmissionAttachment[]; deleted: number[] };
      now: string; // ISO; becomes the next `since`
      /** Which transport delivered this fetch — drives the indicator
       *  in `transportStatus`. `live` = SSE-delta-driven, `polling` = 10s
       *  fallback loop. */
      transport: "live" | "polling";
      /** When set, the reducer raises `arrivalToast` to the number of
       *  newly arrived entries — used by the visibility-refetch path
       *  to surface "n new since you were away". */
      surfaceArrivalToast?: boolean;
      /** When set, the reducer folds arrived entry ids into
       *  `seenEntryIds` — keeps the cross-tab "new since you looked"
       *  badge at 0 while the operator is already on the entries
       *  tab. Independent of the row glow (always fires for arrivals
       *  as a 2.5s announcement cue). */
      markArrivalsAsSeen?: boolean;
    }
  | { type: "transportPaused" }
  | { type: "transportErrored"; message: string }
  /** SSE stream dropped — flip `transportStatus` to "polling" so the
   *  indicator reflects the transport change immediately, before the
   *  next polling-fallback fetch lands. */
  | { type: "liveDisconnected" }

  // ── Entry lifecycle ─────────────────────────────────────────────
  | { type: "entryEdited"; entry: LoadedEntry }
  | { type: "entryDeleted"; entryId: number }
  | { type: "entryEditOpened"; entryId: number }
  | { type: "entryEditClosed" }

  // ── Draft lifecycle ─────────────────────────────────────────────
  | { type: "draftCreated"; draft: DraftEntry }
  | { type: "draftPatched"; draftId: number; data: EntryFormState }
  | { type: "draftFinalized"; draftId: number; entry: LoadedEntry }
  | { type: "draftDiscarded"; draftId: number }
  | {
      type: "draftEditOpened";
      draftId: number;
      addingType: EntryType;
      addingInitial: EntryFormState | null;
    }
  | { type: "draftEditClosed" }
  | { type: "addingFormBumped" }

  // ── Attachment lifecycle ────────────────────────────────────────
  // Single write path for uploads + deletes regardless of scope. The
  // scope is carried explicitly so the reducer can route to the
  // right collection (submission `attachments`, draft.attachments,
  // entry.attachments).
  | { type: "attachmentUploaded"; scope: AttachmentScope; attachment: AnyAttachment }
  | { type: "attachmentDeleted"; scope: AttachmentScope; attachmentId: number }

  // ── Deletion tombstones (optimistic suppression) ────────────────
  // `deletionPending` is dispatched at the START of an optimistic
  // removal (before the network await) so an in-flight merge can't
  // re-inject the row; `deletionSettled` drops the tombstone on rollback
  // (the request failed). Server-confirmed removals clear the tombstone
  // via the `changesMerged` `deleted` channel, not these.
  | { type: "deletionPending"; scope: "entries" | "drafts" | "attachments"; id: number }
  | { type: "deletionSettled"; scope: "entries" | "drafts" | "attachments"; id: number }

  // ── Step / view ─────────────────────────────────────────────────
  | { type: "stepChanged"; step: "entries" | "attachments" | "history" }
  | { type: "entriesTabSeen" }
  | { type: "arrivalGlowCleared"; entryId: number }
  /** Drain the entire recently-arrived set — fires from the editor's
   *  2.5s drain timer after any new id lands. */
  | { type: "arrivalGlowsAllCleared" }
  | { type: "arrivalToastDismissed" }

  // ── Wholesale entries replace ───────────────────────────────────
  // Optimistic entry-list swap (reorder / move) + rollback. Replace
  // by content; reducer short-circuits when the reference matches.
  | { type: "entriesReplaced"; entries: LoadedEntry[] }

  // ── Add flow ────────────────────────────────────────────────────
  // Coordinated mutation of the (addingType, addingInitial) pair
  // WITHOUT touching draftEntryId. Distinct from draftEditOpened/
  // Closed: those also set or clear draftEntryId atomically.
  // Two call sites today:
  //   - Draft conflict resolution: a draft is held; the resolver
  //     keeps draftEntryId + addingType and overwrites only
  //     addingInitial with the merged blob (form remount via
  //     addingFormBumped picks up the new initial values).
  //   - No-draft cancel: clears both fields without touching a
  //     draft row, because there isn't one to close.
  | { type: "addingStateSet"; addingType: EntryType | null; addingInitial: EntryFormState | null }

  // ── Conflict modal ──────────────────────────────────────────────
  | { type: "conflictRaised"; conflict: ActiveConflict }
  | { type: "conflictResolved" }

  // ── Error banner ────────────────────────────────────────────────
  | { type: "errorSet"; message: string | null };
