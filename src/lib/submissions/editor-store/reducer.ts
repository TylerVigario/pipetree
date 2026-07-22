/**
 * Submission editor reducer. Pure — no React, no Zustand, no IO. Every
 * state transition lives here as a `case`. Unit-testable in isolation.
 *
 * Spec: `docs/architecture/submission-editor-state.md` § "Invariants the
 * reducer enforces".
 *
 * The store is the single source of truth for the editor's state;
 * components read via selectors and mutate via dispatched actions.
 */

import type { DraftAttachment } from "@/lib/submissions/draft-types";
import type { AnyAttachment, AttachmentScope, SubmissionAction, SubmissionState } from "./types";

export function reducer(state: SubmissionState, action: SubmissionAction): SubmissionState {
  switch (action.type) {
    // ─────────────────────────────────────────────────────────────
    // Polling / sync
    // ─────────────────────────────────────────────────────────────
    case "changesMerged":
      return mergeChanges(state, action);

    case "transportPaused":
      return state.transportStatus === "paused" ? state : { ...state, transportStatus: "paused" };

    case "transportErrored":
      // Don't write `action.message` to `state.error` — the user-action
      // error banner is for save / submit / delete failures, not
      // transport blips. The `transportStatus === "error"` verdict drives
      // the LiveDot indicator; the message is advisory / log-grade
      // (kept on the action for telemetry hooks).
      return state.transportStatus === "error" ? state : { ...state, transportStatus: "error" };

    case "liveDisconnected":
      return state.transportStatus === "polling" ? state : { ...state, transportStatus: "polling" };

    // ─────────────────────────────────────────────────────────────
    // Entry lifecycle
    // ─────────────────────────────────────────────────────────────
    case "entryEdited":
      return {
        ...state,
        entries: upsertById(state.entries, action.entry, (e) => e.entry.id, action.entry.entry.id),
        // A local edit-save is authorship intent — the entry joins this
        // operator's own sequence for carryforward purposes even if it
        // originally arrived from another device.
        remoteEntryIds: removeFromSet(state.remoteEntryIds, action.entry.entry.id),
      };

    case "entryDeleted":
      // The tombstone was set at delete-initiation via `deletionPending`;
      // this just removes the row and closes the form if it was open.
      return {
        ...state,
        entries: state.entries.filter((e) => e.entry.id !== action.entryId),
        editingEntryId: state.editingEntryId === action.entryId ? null : state.editingEntryId,
        remoteEntryIds: removeFromSet(state.remoteEntryIds, action.entryId),
      };

    case "entryEditOpened":
      return { ...state, editingEntryId: action.entryId };

    case "entryEditClosed":
      return state.editingEntryId === null ? state : { ...state, editingEntryId: null };

    // ─────────────────────────────────────────────────────────────
    // Draft lifecycle
    // ─────────────────────────────────────────────────────────────
    case "draftCreated":
      // Idempotent — if the id already exists (cold-start race
      // between local POST and a polling tick that surfaces it),
      // keep what's already there.
      if (state.drafts.some((d) => d.id === action.draft.id)) return state;
      return { ...state, drafts: [...state.drafts, action.draft] };

    case "draftPatched":
      return {
        ...state,
        drafts: state.drafts.map((d) =>
          d.id === action.draftId ? { ...d, data: action.data } : d,
        ),
      };

    case "draftFinalized":
      // Tombstone set at finalize-initiation via `deletionPending`; finalize
      // also sets the draft's `removedAt` server-side, so the merge `deleted`
      // channel confirms+clears it like any removal. This drops the draft,
      // folds the resulting entry in, and closes the form.
      return {
        ...state,
        drafts: state.drafts.filter((d) => d.id !== action.draftId),
        entries: upsertById(state.entries, action.entry, (e) => e.entry.id, action.entry.entry.id),
        // Finalize is proof of local authorship — un-mark in case a
        // poll echoed this entry before the finalize response landed
        // (the merge would have folded it in as "remote").
        remoteEntryIds: removeFromSet(state.remoteEntryIds, action.entry.entry.id),
        draftEntryId: state.draftEntryId === action.draftId ? null : state.draftEntryId,
        addingType: state.draftEntryId === action.draftId ? null : state.addingType,
        addingInitial: state.draftEntryId === action.draftId ? null : state.addingInitial,
      };

    case "draftDiscarded":
      // Tombstone set at discard-initiation via `deletionPending`.
      return {
        ...state,
        drafts: state.drafts.filter((d) => d.id !== action.draftId),
        draftEntryId: state.draftEntryId === action.draftId ? null : state.draftEntryId,
        addingType: state.draftEntryId === action.draftId ? null : state.addingType,
        addingInitial: state.draftEntryId === action.draftId ? null : state.addingInitial,
      };

    case "draftEditOpened":
      return {
        ...state,
        draftEntryId: action.draftId,
        addingType: action.addingType,
        addingInitial: action.addingInitial,
      };

    case "draftEditClosed":
      return {
        ...state,
        draftEntryId: null,
        addingType: null,
        addingInitial: null,
      };

    case "addingFormBumped":
      return { ...state, addingFormVersion: state.addingFormVersion + 1 };

    // ─────────────────────────────────────────────────────────────
    // Attachment lifecycle — routed by scope
    // ─────────────────────────────────────────────────────────────
    case "attachmentUploaded":
      return upsertAttachment(state, action.scope, action.attachment);

    case "attachmentDeleted":
      return removeAttachment(state, action.scope, action.attachmentId);

    // ─────────────────────────────────────────────────────────────
    // Deletion tombstones (optimistic suppression)
    // ─────────────────────────────────────────────────────────────
    case "deletionPending":
      return {
        ...state,
        pendingDeletions: {
          ...state.pendingDeletions,
          [action.scope]: addToSet(state.pendingDeletions[action.scope], action.id),
        },
      };

    case "deletionSettled":
      return {
        ...state,
        pendingDeletions: {
          ...state.pendingDeletions,
          [action.scope]: removeFromSet(state.pendingDeletions[action.scope], action.id),
        },
      };

    // ─────────────────────────────────────────────────────────────
    // Step / view
    // ─────────────────────────────────────────────────────────────
    case "stepChanged":
      return state.step === action.step ? state : { ...state, step: action.step };

    case "entriesTabSeen":
      return {
        ...state,
        seenEntryIds: new Set(state.entries.map((e) => e.entry.id)),
      };

    case "arrivalGlowCleared":
      if (!state.recentlyArrivedEntryIds.has(action.entryId)) return state;
      return {
        ...state,
        recentlyArrivedEntryIds: removeFromSet(state.recentlyArrivedEntryIds, action.entryId),
      };

    case "arrivalGlowsAllCleared":
      return state.recentlyArrivedEntryIds.size === 0
        ? state
        : { ...state, recentlyArrivedEntryIds: new Set() };

    case "arrivalToastDismissed":
      return state.arrivalToast === null ? state : { ...state, arrivalToast: null };

    // ─────────────────────────────────────────────────────────────
    // Wholesale entries replace (optimistic reorder/move + rollback)
    // — short-circuit on reference identity so a no-op doesn't churn.
    // ─────────────────────────────────────────────────────────────
    case "entriesReplaced":
      return state.entries === action.entries ? state : { ...state, entries: action.entries };

    case "addingStateSet":
      return state.addingType === action.addingType && state.addingInitial === action.addingInitial
        ? state
        : {
            ...state,
            addingType: action.addingType,
            addingInitial: action.addingInitial,
          };

    // ─────────────────────────────────────────────────────────────
    // Conflict modal
    // ─────────────────────────────────────────────────────────────
    case "conflictRaised":
      return { ...state, activeConflict: action.conflict };

    case "conflictResolved":
      return state.activeConflict === null ? state : { ...state, activeConflict: null };

    // ─────────────────────────────────────────────────────────────
    // Error banner
    // ─────────────────────────────────────────────────────────────
    case "errorSet":
      return state.error === action.message ? state : { ...state, error: action.message };
  }
}

// ─────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────

function upsertById<T>(arr: T[], item: T, idOf: (x: T) => number, id: number): T[] {
  const idx = arr.findIndex((x) => idOf(x) === id);
  if (idx === -1) return [...arr, item];
  if (arr[idx] === item) return arr;
  const next = arr.slice();
  next[idx] = item;
  return next;
}

function addToSet<T>(set: Set<T>, value: T): Set<T> {
  if (set.has(value)) return set;
  const next = new Set(set);
  next.add(value);
  return next;
}

function removeFromSet<T>(set: Set<T>, value: T): Set<T> {
  if (!set.has(value)) return set;
  const next = new Set(set);
  next.delete(value);
  return next;
}

function upsertAttachment(
  state: SubmissionState,
  scope: AttachmentScope,
  attachment: AnyAttachment,
): SubmissionState {
  // Dedupe by id is mandatory — handleScopedComplete on the consumer
  // side and the polling merge can both deliver the same upload's
  // completion event. First writer wins.
  switch (scope.kind) {
    case "submission": {
      if (state.attachments.some((a) => a.id === attachment.id)) return state;
      return {
        ...state,
        attachments: [...state.attachments, attachment],
      };
    }
    case "draft": {
      const draftId = scope.draftId;
      return {
        ...state,
        drafts: state.drafts.map((d) => {
          if (d.id !== draftId) return d;
          const existing = d.attachments ?? [];
          if (existing.some((a) => a.id === attachment.id)) return d;
          return { ...d, attachments: [...existing, attachment as DraftAttachment] };
        }),
      };
    }
    case "entry": {
      // Entry-attached photos live on the typed inspection child
      // under each `LoadedEntry` variant (`entry.entry.attachments`).
      // The store owns `entries`, so this dispatch is the only path
      // that updates the count on
      // upload — without it, the badge stays stale until the next
      // poll merges the server's response.
      const entryId = scope.entryId;
      let mutated = false;
      const nextEntries = state.entries.map((e) => {
        if (e.entry.id !== entryId) return e;
        const existing = e.entry.attachments ?? [];
        if (existing.some((a) => a.id === attachment.id)) return e;
        mutated = true;
        return {
          ...e,
          entry: { ...e.entry, attachments: [...existing, attachment] },
        } as typeof e;
      });
      return mutated ? { ...state, entries: nextEntries } : state;
    }
  }
}

function removeAttachment(
  state: SubmissionState,
  scope: AttachmentScope,
  attachmentId: number,
): SubmissionState {
  switch (scope.kind) {
    case "submission":
      // Only submission-scope attachments get a tombstone: they re-inject via
      // the top-level `attachments.upserted` channel (which the merge filters)
      // AND are confirmable via the `attachment_deleted` events the `/changes`
      // `attachments.deleted` channel reports. Entry/draft-scope deletes have
      // neither — they ride the parent entry/draft upsert — so tombstoning them
      // would do nothing useful and never clear (it would leak).
      return {
        ...state,
        attachments: state.attachments.filter((a) => a.id !== attachmentId),
        pendingDeletions: {
          ...state.pendingDeletions,
          attachments: addToSet(state.pendingDeletions.attachments, attachmentId),
        },
      };
    case "draft": {
      const draftId = scope.draftId;
      return {
        ...state,
        drafts: state.drafts.map((d) => {
          if (d.id !== draftId) return d;
          const existing = d.attachments ?? [];
          return { ...d, attachments: existing.filter((a) => a.id !== attachmentId) };
        }),
      };
    }
    case "entry": {
      const entryId = scope.entryId;
      return {
        ...state,
        entries: state.entries.map((e) => {
          if (e.entry.id !== entryId) return e;
          return {
            ...e,
            entry: {
              ...e.entry,
              attachments: (e.entry.attachments ?? []).filter((a) => a.id !== attachmentId),
            },
          } as typeof e;
        }),
      };
    }
  }
}

function mergeChanges(
  state: SubmissionState,
  action: Extract<SubmissionAction, { type: "changesMerged" }>,
): SubmissionState {
  const heldEntryId = state.editingEntryId;
  const heldDraftId = state.draftEntryId;

  // Filter out anything tombstoned locally — an in-flight or older fetch may
  // carry a row whose local removal the server stream hasn't confirmed yet.
  // (Finalized drafts never reach `upserted`: finalize sets `removedAt`, so
  // they arrive only in the `deleted` channel below.)
  const upsertedEntries = action.entries.upserted.filter(
    (e) => !state.pendingDeletions.entries.has(e.entry.id),
  );
  const upsertedDrafts = action.drafts.upserted.filter(
    (d) => !state.pendingDeletions.drafts.has(d.id),
  );
  const upsertedAttachments = action.attachments.upserted.filter(
    (a) => !state.pendingDeletions.attachments.has(a.id),
  );

  const deletedEntryIds = new Set(action.entries.deleted);
  const deletedDraftIds = new Set(action.drafts.deleted);
  const deletedAttachmentIds = new Set(action.attachments.deleted);

  // Apply entry deletes + upserts. Held entry preserved if it
  // appears in upserts (peer edits while user is in the form go to
  // the conflict modal via the 409 path on save, not via merge).
  const liveEntries = state.entries.filter((e) => !deletedEntryIds.has(e.entry.id));
  const entriesById = new Map(liveEntries.map((e) => [e.entry.id, e]));
  for (const e of upsertedEntries) {
    if (e.entry.id === heldEntryId && entriesById.has(e.entry.id)) continue;
    entriesById.set(e.entry.id, e);
  }
  const nextEntries = Array.from(entriesById.values());

  // Drafts — same shape, but the held draft's `data` blob is
  // protected unconditionally per multi-device-editing.md. (Peer
  // edits to drafts the operator isn't actively editing flow
  // through.)
  const liveDrafts = state.drafts.filter((d) => !deletedDraftIds.has(d.id));
  const draftsById = new Map(liveDrafts.map((d) => [d.id, d]));
  for (const d of upsertedDrafts) {
    if (d.id === heldDraftId && draftsById.has(d.id)) continue;
    draftsById.set(d.id, d);
  }
  const nextDrafts = Array.from(draftsById.values());

  // Submission-scope attachments only here. Draft-scope attachments
  // live inside their drafts and arrive nested in `upsertedDrafts`.
  const liveAttachments = state.attachments.filter((a) => !deletedAttachmentIds.has(a.id));
  const attachmentsById = new Map(liveAttachments.map((a) => [a.id, a]));
  for (const a of upsertedAttachments) {
    attachmentsById.set(a.id, a);
  }
  const nextAttachments = Array.from(attachmentsById.values());

  // Recently-arrived tracking — entries that appeared in this merge
  // and weren't in local state before.
  const prevEntryIds = new Set(state.entries.map((e) => e.entry.id));
  const arrivedEntryIds = new Set<number>();
  for (const e of upsertedEntries) {
    if (!prevEntryIds.has(e.entry.id)) arrivedEntryIds.add(e.entry.id);
  }
  const nextRecentlyArrived =
    arrivedEntryIds.size === 0
      ? state.recentlyArrivedEntryIds
      : new Set([...state.recentlyArrivedEntryIds, ...arrivedEntryIds]);

  // Provenance ledger — same fold-in condition as the glow,
  // but durable: carryforward excludes these ids so a colleague's
  // synced-in entry never pre-fills this operator's next entry.
  // Local actions (`draftFinalized` / `entryEdited`) un-mark.
  // Server-confirmed deletes clean the ledger too — without that, a
  // long-lived collaborative session grows (and persists) ids for
  // entries that no longer exist.
  let nextRemoteEntryIds = state.remoteEntryIds;
  if (arrivedEntryIds.size > 0 || deletedEntryIds.size > 0) {
    nextRemoteEntryIds = new Set(state.remoteEntryIds);
    for (const id of deletedEntryIds) nextRemoteEntryIds.delete(id);
    for (const id of arrivedEntryIds) nextRemoteEntryIds.add(id);
  }

  // Visibility-refetch arrival toast: the caller flagged this fetch
  // as "post-visibility," so any new entries become the "n new since
  // you were away" surface. Cleared via `arrivalToastDismissed`.
  const nextArrivalToast =
    action.surfaceArrivalToast && arrivedEntryIds.size > 0
      ? arrivedEntryIds.size
      : state.arrivalToast;

  // Auto-fold arrivals into `seenEntryIds` when the operator is
  // already on the entries tab — keeps the cross-tab "new since you
  // looked" badge at 0 while the user is actively watching. The row
  // glow still fires (it's a 2.5s announcement cue, separate concern
  // from the badge tracker).
  const nextSeenEntryIds =
    action.markArrivalsAsSeen && arrivedEntryIds.size > 0
      ? new Set([...state.seenEntryIds, ...arrivedEntryIds])
      : state.seenEntryIds;

  // Drop a tombstone ONLY when this merge's `deleted` channel confirms the
  // server has the removal — never unconditionally. An overlapping older
  // fetch that carried the row in `upserted` was filtered above but does not
  // clear the tombstone, so it cannot re-inject the row. The id stops being
  // tombstoned the moment the server stream agrees it's gone (and from then
  // it won't appear in `upserted` either).
  const clearConfirmed = (pending: Set<number>, confirmed: Set<number>): Set<number> => {
    if (pending.size === 0 || confirmed.size === 0) return pending;
    // Clone at most once, and only if a removal actually happens — so an
    // unchanged set keeps its identity (no churn) and a big `deleted` list
    // doesn't re-clone per id.
    let next: Set<number> | null = null;
    for (const id of confirmed) {
      if (pending.has(id)) {
        next ??= new Set(pending);
        next.delete(id);
      }
    }
    return next ?? pending;
  };
  const nextPendingDeletions = {
    entries: clearConfirmed(state.pendingDeletions.entries, deletedEntryIds),
    drafts: clearConfirmed(state.pendingDeletions.drafts, deletedDraftIds),
    attachments: clearConfirmed(state.pendingDeletions.attachments, deletedAttachmentIds),
  };

  return {
    ...state,
    entries: nextEntries,
    drafts: nextDrafts,
    attachments: nextAttachments,
    transportStatus: action.transport === "live" ? "live" : "polling",
    lastChangesSince: action.now,
    recentlyArrivedEntryIds: nextRecentlyArrived,
    remoteEntryIds: nextRemoteEntryIds,
    arrivalToast: nextArrivalToast,
    seenEntryIds: nextSeenEntryIds,
    pendingDeletions: nextPendingDeletions,
  };
}
