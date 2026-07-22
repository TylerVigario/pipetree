"use client";

/**
 * Draft auto-save lifecycle. Owns the 2s debounced timer, the
 * per-draft baseline that drives field-level optimistic-locking,
 * and the cross-cut state that keeps polling, finalize, and the
 * conflict modal coherent during a save.
 *
 * Save semantics ([`docs/entry/multi-device-editing.md`](../../../../../docs/entry/multi-device-editing.md)
 * § "Field-level patch body"):
 *
 *   - 200 → baseline = data, draft.data updated locally.
 *   - 409 → conflict modal opens with the field diff.
 *   - 410 → the draft is gone server-side (removedAt set). If a local
 *     tombstone exists it's OUR own in-flight finalize/discard racing
 *     this save — stay silent, that flow owns the UX. Otherwise a peer
 *     finalized/discarded it: drop locally + surface the banner.
 *   - Other non-2xx → silent (caller will retry on next keystroke).
 *
 * Companion to `useChangeStream` (which owns the polling transport).
 * Doomed PATCHes are short-circuited via the store's `pendingDeletions`
 * tombstones + draft presence (`isDraftGone`) — the single suppression
 * source of truth, not a shared `cancelled*` ref.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { StoreApi } from "zustand";
import type { SubmissionStore } from "@/lib/submissions/editor-store";
import type { DraftEntry } from "@/lib/submissions/draft-types";
import { buildPatches, type FieldConflict } from "@/lib/submissions/patches";
import type { EntryFormState } from "./entry-form";

interface UseDraftEntryFormArgs {
  submissionId: number;
  store: StoreApi<SubmissionStore>;
  /** Initial drafts from SSR. Used only to seed the baseline map
   *  on mount; subsequent updates come through the save path. */
  initialDrafts: DraftEntry[];
}

export interface DraftEntryFormApi {
  /** Schedule a 2s-debounced save for `draftId` with `data`. The
   *  most recent call before the timer fires wins. */
  saveDraftData: (draftId: number, data: EntryFormState) => void;
  /** Synchronously fire any pending debounced save and clear the
   *  timer. Used on minimize / switch / tap-while-open to flush
   *  in-progress text without waiting the full 2s. */
  flushDraftSaveTimer: () => void;
  /** Drop any pending debounced save and clear the timer. Use
   *  ONLY when the draft is about to be deleted / finalized — the
   *  typed bytes are irrelevant in that case. For preserve-text
   *  scenarios use `flushDraftSaveTimer`. */
  cancelDraftSaveTimer: () => void;
  /** EntryForm-shaped `onDraftSave` callback. Reads the active
   *  draft id from the store at call time (no stale closure
   *  capture); routes to `saveDraftData`. */
  handleDraftSave: (data: EntryFormState) => void;
  /** Per-draft baseline map. The save path reads / writes this;
   *  finalize / cancel-draft also touch it (delete on cleanup,
   *  set on createDraft for the seeded initial blob). */
  draftBaselineRef: React.RefObject<Map<number, EntryFormState>>;
  /** True while a PATCH is in flight. Polling reads via the ref
   *  to pause itself; the editor renders the indicator from the
   *  state value. */
  draftSavingRef: React.RefObject<boolean>;
  draftSaving: boolean;
}

export function useDraftEntryForm({
  submissionId,
  store,
  initialDrafts,
}: UseDraftEntryFormArgs): DraftEntryFormApi {
  // A draft is "not saveable" when it's tombstoned (being finalized/discarded)
  // or already gone from the store — the single source of truth, replacing the
  // shared `cancelledDraftIds` ref. Stable (store ref) so callers can list it.
  const isDraftGone = useCallback(
    (draftId: number): boolean => {
      const s = store.getState();
      return s.pendingDeletions.drafts.has(draftId) || !s.drafts.some((d) => d.id === draftId);
    },
    [store],
  );
  const [draftSaving, setDraftSaving] = useState(false);

  // Refs that survive across renders. Identity-stable for the
  // lifetime of the component, so they're safe to thread into
  // closures and event handlers without putting them in deps.
  const draftSavingRef = useRef(draftSaving);
  useEffect(() => {
    draftSavingRef.current = draftSaving;
  });

  /** Last server-confirmed draft state per draftId — what
   *  buildPatches diffs against. Seeded from initialDrafts at
   *  mount; updated on every successful save. Finalize / cancel
   *  paths in submission-editor delete entries directly. */
  const draftBaselineRef = useRef(
    new Map<number, EntryFormState>(
      initialDrafts.map((d) => [d.id, (d.data ?? {}) as unknown as EntryFormState]),
    ),
  );

  /** Latest typed form state per draftId. Updated on every
   *  keystroke via saveDraftData. Lets flushDraftSaveTimer fire
   *  the most recent content even if the timer was about to
   *  reset. Per-id so a flush during a draft switch sends the
   *  right content for the right draft. */
  const pendingDraftSaveRef = useRef(new Map<number, EntryFormState>());

  /** Single in-flight debounce timer. Replacing it on each
   *  keystroke is what makes the save debounced — only the last
   *  arming inside any 2s window fires. */
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Per-draft in-flight save tracking. Without this, a save fired
   *  during a previous save's network round-trip would read a stale
   *  baseline (the previous save hasn't returned to advance it yet)
   *  and send `from` values that no longer match server state →
   *  false-positive 409 conflict, even with a single editor. The
   *  symptom was "random conflict-resolution pop-ups when I'm the
   *  only editor" — typically triggered on slow networks (RTT > 2s
   *  debounce window) or rapid flushes (tap-menu, switch-draft)
   *  followed by more typing. */
  const inFlightSaveRef = useRef(new Map<number, Promise<void>>());

  /** Save data queued behind an in-flight save for the same draftId.
   *  Latest wins — overwriting on re-entry is intentional. When the
   *  in-flight save's `finally` runs, the queue is drained with the
   *  freshly-advanced baseline. */
  const queuedSaveDataRef = useRef(new Map<number, EntryFormState>());

  /** Network-side of one save. Reads the live baseline, builds the
   *  patches, fires the PATCH, dispatches per-status. Pure side-
   *  effects; no in-flight bookkeeping (that's `performDraftSave`'s
   *  job). Resolves regardless of outcome so the orchestrator's
   *  drain loop always runs. */
  const runDraftSave = useCallback(
    async (draftId: number, data: EntryFormState): Promise<void> => {
      if (isDraftGone(draftId)) return;
      // Baseline = last server-confirmed state. First save uses
      // an empty object so every key looks new
      // (`{from: null, to: <val>}`) — matches the server's
      // null-default convention.
      const baseline = draftBaselineRef.current.get(draftId) ?? ({} as EntryFormState);
      const patches = buildPatches(baseline, data);
      if (Object.keys(patches).length === 0) return;
      try {
        const res = await fetch(`/api/submissions/${submissionId}/drafts/${draftId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patches }),
        });
        if (res.status === 409) {
          const body = (await res.json().catch(() => null)) as {
            conflicts?: FieldConflict[];
            current?: Record<string, unknown>;
          } | null;
          store.getState().dispatch({
            type: "conflictRaised",
            conflict: {
              source: "draft",
              draftId,
              conflicts: body?.conflicts ?? [],
              pendingPatches: patches,
              serverCurrent: body?.current ?? {},
            },
          });
          return;
        }
        if (res.status === 410) {
          // The draft is gone server-side (removedAt set). Two origins:
          //   (a) THIS device's own in-flight finalize/discard — those
          //       tombstone the draft (deletionPending) *before* the
          //       POST/DELETE that sets removedAt, so an auto-save PATCH
          //       still in flight loses the race to the cascade and 410s
          //       against our own draft. This is the self-410 behind
          //       "fields wiped when another tab joins."
          //   (b) a genuine peer finalize/discard — no local tombstone.
          // The tombstone is the disambiguator: it's set only by our own
          // finalizeEntry / cancelDraftEntry (or this branch's peer case).
          const ownInitiated = store.getState().pendingDeletions.drafts.has(draftId);
          // Drop local save bookkeeping either way — the draft no longer
          // exists, so the drain loop must not replay a stale PATCH (it
          // would 410 again) and the baseline for a gone id is dead weight.
          draftBaselineRef.current.delete(draftId);
          queuedSaveDataRef.current.delete(draftId);
          if (ownInitiated) {
            // Our own finalize/discard owns the form close + the entry
            // insertion (draftFinalized) or tombstone settle. The auto-
            // save PATCH merely lost the race — stay silent. Closing the
            // form or banner-ing here would double-fire and mis-attribute
            // the user's own action to "another device."
            return;
          }
          // Genuine peer finalize/discard. Tombstone so a concurrent
          // fetch that snapshotted the draft pre-removal can't re-inject
          // it via `upserted` after we drop it; the `deleted` channel
          // clears the tombstone on a later cursor. Read finalizedEntryId
          // to distinguish the banner copy: non-null = finalized.
          const body410 = (await res.json().catch(() => null)) as {
            finalizedEntryId?: number | null;
          } | null;
          const wasFinalized = (body410?.finalizedEntryId ?? null) !== null;
          store.getState().dispatch({ type: "deletionPending", scope: "drafts", id: draftId });
          // `draftDiscarded` already clears store.draftEntryId +
          // addingType + addingInitial when the discarded draft was
          // the held one — no separate parent-mirror clearing needed
          // post the edit-flow store migration.
          store.getState().dispatch({ type: "draftDiscarded", draftId });
          store.getState().dispatch({
            type: "errorSet",
            message: wasFinalized
              ? "Another device already saved this entry. Your unsaved changes here were not applied."
              : "Another device discarded this draft. Your unsaved changes here were not applied.",
          });
          return;
        }
        if (!res.ok) return;
        // Re-check cancellation: the user may have finalized/discarded
        // this draft DURING the round-trip. Without this guard the
        // success path would re-seed draftBaselineRef and dispatch
        // `draftPatched` — and since `draftPatched` upserts, it would
        // resurrect a ghost row for a draft that's already gone.
        if (isDraftGone(draftId)) return;
        // Server accepted patches — update baseline + dispatch
        // `draftPatched` so the store reflects the new blob.
        draftBaselineRef.current.set(draftId, data);
        store.getState().dispatch({ type: "draftPatched", draftId, data });
      } catch {
        // Network failure: leave the baseline alone. The next save
        // attempt will diff against the same baseline and retry.
      }
    },
    [submissionId, store, isDraftGone],
  );

  /** Orchestrator. Serializes saves per-draftId so save #2's
   *  baseline read always reflects save #1's server-acknowledged
   *  state. If a save is in flight for this draftId, the latest
   *  data is queued (overwriting any prior queued data — only the
   *  most recent typed state is relevant). An async drain loop runs
   *  until the queue is empty. `draftSaving` is refcounted by the
   *  in-flight map's size so concurrent saves for *different*
   *  draftIds (e.g. a flush touching multiple held drafts) keep
   *  polling paused until ALL are done. */
  const performDraftSave = useCallback(
    (draftId: number, data: EntryFormState) => {
      if (isDraftGone(draftId)) return;
      if (inFlightSaveRef.current.has(draftId)) {
        queuedSaveDataRef.current.set(draftId, data);
        return;
      }
      const drain = async (initial: EntryFormState): Promise<void> => {
        try {
          let next: EntryFormState | undefined = initial;
          while (next !== undefined) {
            await runDraftSave(draftId, next);
            next = queuedSaveDataRef.current.get(draftId);
            if (next !== undefined) queuedSaveDataRef.current.delete(draftId);
          }
        } catch {
          // runDraftSave handles expected network / 409 / 410 paths
          // internally. An unexpected throw (e.g., reducer invariant
          // violation) leaves the queue with data that's now older
          // than what the user has typed since — replaying it would
          // overwrite newer state. Drop the queue; the next debounce
          // tick picks up from current.
          queuedSaveDataRef.current.delete(draftId);
        } finally {
          inFlightSaveRef.current.delete(draftId);
          // Refcount via the map: only clear the indicator when no
          // drafts are saving at all. Otherwise a concurrent save
          // for a different draftId would have polling resume
          // mid-flight against an in-progress write.
          setDraftSaving(inFlightSaveRef.current.size > 0);
        }
      };
      inFlightSaveRef.current.set(draftId, drain(data));
      setDraftSaving(true);
    },
    [runDraftSave, isDraftGone],
  );

  const cancelDraftSaveTimer = useCallback(() => {
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    pendingDraftSaveRef.current.clear();
  }, []);

  const flushDraftSaveTimer = useCallback(() => {
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    const pending = pendingDraftSaveRef.current;
    if (pending.size === 0) return;
    for (const [draftId, data] of pending) {
      performDraftSave(draftId, data);
    }
    pending.clear();
  }, [performDraftSave]);

  const saveDraftData = useCallback(
    (draftId: number, data: EntryFormState) => {
      if (isDraftGone(draftId)) return;
      pendingDraftSaveRef.current.set(draftId, data);
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
      draftTimerRef.current = setTimeout(() => {
        draftTimerRef.current = null;
        const pending = pendingDraftSaveRef.current.get(draftId);
        pendingDraftSaveRef.current.delete(draftId);
        if (pending === undefined) return;
        performDraftSave(draftId, pending);
      }, 2000);
    },
    [performDraftSave, isDraftGone],
  );

  /** EntryForm calls `onDraftSave(state)` on every state mutation.
   *  We route to `saveDraftData(draftId, state)` — the active
   *  draft id comes from the store so we don't capture a stale
   *  closure. Stable identity so EntryForm's effect deps don't
   *  re-fire each render. */
  const handleDraftSave = useCallback(
    (data: EntryFormState) => {
      const draftEntryId = store.getState().draftEntryId;
      if (draftEntryId !== null) saveDraftData(draftEntryId, data);
    },
    [store, saveDraftData],
  );

  return {
    saveDraftData,
    flushDraftSaveTimer,
    cancelDraftSaveTimer,
    handleDraftSave,
    draftBaselineRef,
    draftSavingRef,
    draftSaving,
  };
}
