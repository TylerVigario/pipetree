"use client";

/**
 * Submission editor sync transport. Server-Sent Events delivers
 * `{ kind: "delta" }` notifications; a 10s polling loop is the
 * fallback when SSE is unavailable. Both paths share the same fetch
 * + dispatch — only the `transport` tag on `changesMerged` differs.
 *
 * Wire shape per `docs/platform/realtime.md` "Wire protocol": SSE is
 * a notification channel only, and all authoritative data flows
 * through `GET /api/submissions/{id}/changes?since=<iso>`. The event
 * tells the client *when* to fetch.
 *
 * Delivery is at-least-once via the cursor — every successful fetch
 * advances `lastChangesSince`, and on reconnect (SSE dropped, PWA
 * foregrounded, deploy completed) the client refetches from
 * `lastChangesSince` and the server returns everything missed in the
 * gap. Dropped SSE events are not a correctness issue.
 *
 * `EventSource` handles reconnect natively — no hand-rolled backoff,
 * no manual reconnect timer. The browser drives the lifecycle; we
 * just react to `open` / `message` / `error`.
 *
 * All mutations go through `store.dispatch(...)` — no parent
 * component mirrors remain.
 */

import { useEffect } from "react";
import type { StoreApi } from "zustand";
import type { SubmissionStore } from "@/lib/submissions/editor-store";
import type { LoadedEntry } from "@/lib/submissions/entries/load";
import type { DraftEntry } from "@/lib/submissions/draft-types";
import type { SubmissionAttachment } from "./attachments-step";
import type { EntryFormState } from "./entry-form";

interface DeltaResponse {
  entries: { upserted: LoadedEntry[]; deleted: number[] };
  drafts: { upserted: DraftEntry[]; deleted: number[] };
  attachments: { upserted: SubmissionAttachment[]; deleted: number[] };
  now: string;
}

interface UseChangeStreamArgs {
  submissionId: number;
  store: StoreApi<SubmissionStore>;
  /** Fetching pauses while a draft auto-save is in flight to avoid
   *  the response racing the save's pending PATCH. */
  draftSavingRef: React.RefObject<boolean>;
  /** Marks the next fetch as a "post-visibility" refetch so its
   *  arrivals trigger the toast instead of just the silent glow. */
  visibilityRefetchPendingRef: React.RefObject<boolean>;
  /** Per-draft baseline for the field-level optimistic-locking save
   *  path. Owned by `useDraftEntryForm`. */
  draftBaselineRef: React.RefObject<Map<number, EntryFormState>>;
}

const POLL_FALLBACK_INTERVAL_MS = 10_000;
const DELTA_DEBOUNCE_MS = 200;

export function useChangeStream({
  submissionId,
  store,
  draftSavingRef,
  visibilityRefetchPendingRef,
  draftBaselineRef,
}: UseChangeStreamArgs): void {
  useEffect(() => {
    let cancelled = false;

    // ── Transport state ─────────────────────────────────────────────
    // `es` holds the active EventSource. `liveConnected` reflects the
    // OPEN state — false during the initial handshake, false after
    // `onerror` fires until the next `onopen`. EventSource auto-
    // reconnects internally, so `es` may stay non-null across a
    // brief network blip even though `liveConnected` is false during
    // the gap. Polling-fallback timer runs only when `liveConnected`
    // is false.
    let es: EventSource | null = null;
    let liveConnected = false;
    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let deltaDebounce: ReturnType<typeof setTimeout> | null = null;

    // ── Fetch ───────────────────────────────────────────────────────

    const fetchChanges = async (transport: "live" | "polling"): Promise<void> => {
      if (cancelled) return;
      if (
        typeof document === "undefined" ||
        document.visibilityState !== "visible" ||
        !navigator.onLine
      ) {
        store.getState().dispatch({ type: "transportPaused" });
        return;
      }
      if (draftSavingRef.current) {
        // Bounced — try again next tick. Polling-fallback's schedule
        // loop will fire 10s later; the SSE-delta path is naturally
        // re-triggered by the next delta event.
        return;
      }

      try {
        const stateBefore = store.getState();
        const since = stateBefore.lastChangesSince;
        const res = await fetch(
          `/api/submissions/${submissionId}/changes?since=${encodeURIComponent(since)}`,
        );
        if (!res.ok) throw new Error(`status ${res.status}`);
        const data = (await res.json()) as DeltaResponse;
        if (cancelled) return;

        const heldDraftId = stateBefore.draftEntryId;

        // The reducer's mergeChanges computes the arrival set itself by
        // comparing `upserted` against state.entries — we just flag
        // whether to ALSO surface the toast and/or fold the arrivals
        // into `seenEntryIds`. Toast fires only on visibility refetch;
        // seen-fold only when the operator is already on the entries
        // tab (the tab is showing the rows as they land).
        const surfaceArrivalToast = visibilityRefetchPendingRef.current;
        const markArrivalsAsSeen = stateBefore.step === "entries";
        if (surfaceArrivalToast) visibilityRefetchPendingRef.current = false;

        // ── Per-draft baseline refresh ───────────────────────────
        // The next save's `from` values must match server state so
        // optimistic locking lines up. Skip the held draft — its
        // baseline must stay frozen mid-edit so peer-overlap surfaces
        // as a 409 (Principle 4), and to keep the form's auto-save
        // from racing the baseline mutation. See
        // docs/entry/multi-device-editing.md § "Held-always".
        for (const d of data.drafts.upserted) {
          if (d.id === heldDraftId) continue;
          draftBaselineRef.current.set(d.id, (d.data ?? {}) as unknown as EntryFormState);
        }

        // ── Finalized-or-discarded-elsewhere detection ───────────
        // A held draft landing in the `deleted` channel means it was
        // finalized/discarded. The tombstone disambiguates origin: our
        // own in-flight finalize/discard tombstones the draft first (and
        // for finalize, draftEntryId isn't cleared until the POST
        // resolves), so without the guard we'd show a false "another
        // device" + close the form mid-finalize. Tombstone present →
        // ours, stay silent; absent → genuine peer, close + banner. This
        // is the symmetric twin of the PATCH-410 guard in
        // use-draft-entry-form.ts; both were the "fields wiped" bug.
        const heldDraftIdNow = store.getState().draftEntryId;
        if (
          heldDraftIdNow !== null &&
          data.drafts.deleted.includes(heldDraftIdNow) &&
          !store.getState().pendingDeletions.drafts.has(heldDraftIdNow)
        ) {
          draftBaselineRef.current.delete(heldDraftIdNow);
          // `draftDiscarded` clears draftEntryId — so the next poll's
          // `heldDraftIdNow` is null and this branch won't re-fire.
          store.getState().dispatch({ type: "draftDiscarded", draftId: heldDraftIdNow });
          store.getState().dispatch({
            type: "errorSet",
            message: "Another device already saved or discarded this entry.",
          });
        }

        // ── Store dispatch ───────────────────────────────────────
        // changesMerged sets transportStatus, computes the arrival set,
        // raises arrivalToast / folds seenEntryIds, AND filters upserts
        // against the store's `pendingDeletions` tombstones (the single
        // suppression mechanism — no client-side pre-filter here).
        store.getState().dispatch({
          type: "changesMerged",
          entries: data.entries,
          drafts: data.drafts,
          attachments: data.attachments,
          now: data.now,
          transport,
          surfaceArrivalToast,
          markArrivalsAsSeen,
        });
      } catch {
        if (!cancelled) {
          store
            .getState()
            .dispatch({ type: "transportErrored", message: "Failed to fetch submission changes." });
        }
      }
    };

    // ── Polling fallback ────────────────────────────────────────────
    // Active only when the SSE stream is down. 10s loop, reschedules
    // itself until either cancellation or SSE reconnect stops it.

    const clearPoll = (): void => {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    };

    const schedulePoll = (): void => {
      clearPoll();
      pollTimer = setTimeout(() => {
        pollTimer = null;
        if (cancelled || liveConnected) return;
        void fetchChanges("polling").finally(() => {
          if (cancelled || liveConnected) return;
          schedulePoll();
        });
      }, POLL_FALLBACK_INTERVAL_MS);
    };

    // ── Delta debounce ──────────────────────────────────────────────
    // Multiple delta events within 200ms collapse to one fetch.
    // Server can over-emit `delta` without hurting correctness — see
    // docs/platform/realtime.md "Wire protocol".

    const scheduleDeltaFetch = (): void => {
      if (deltaDebounce) clearTimeout(deltaDebounce);
      deltaDebounce = setTimeout(() => {
        deltaDebounce = null;
        if (cancelled) return;
        void fetchChanges(liveConnected ? "live" : "polling");
      }, DELTA_DEBOUNCE_MS);
    };

    // ── EventSource lifecycle ───────────────────────────────────────

    const openEs = (): void => {
      if (cancelled || es) return;
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;

      // Arm the polling fallback BEFORE opening the EventSource so
      // an SSE handshake that hangs (network/proxy issue, server not
      // yet ready post-deploy) doesn't leave the client with no
      // transport. If `onopen` fires before the 10s timer, it calls
      // `clearPoll()` and the fallback never fires.
      schedulePoll();

      const url = `/api/realtime/submissions/${submissionId}`;
      let source: EventSource;
      try {
        source = new EventSource(url);
      } catch {
        // EventSource construction can throw in obscure paths (CSP
        // mismatch, malformed URL). Stay on polling — there's no
        // useful client-side retry for these.
        return;
      }
      es = source;

      source.onopen = () => {
        if (cancelled) return;
        liveConnected = true;
        clearPoll();
        // Catch-up: any deltas during the disconnect window are
        // replayed by the `since=lastChangesSince` cursor.
        void fetchChanges("live");
      };

      source.onmessage = (event) => {
        if (cancelled) return;
        let msg: { kind?: string };
        try {
          msg = JSON.parse(typeof event.data === "string" ? event.data : "") as { kind?: string };
        } catch {
          return;
        }
        if (msg.kind === "delta") {
          scheduleDeltaFetch();
        }
        // Comment frames (`:ping`, `:open`) are filtered out by the
        // EventSource parser — they never reach `onmessage`. Other
        // event kinds (e.g. "error" wire frames) are observed but
        // not acted on yet.
      };

      source.onerror = () => {
        if (cancelled) return;
        // EventSource auto-reconnects internally — we don't close,
        // we don't schedule a manual retry. On the connected →
        // disconnected transition we reflect the change in the
        // indicator and arm the polling fallback. Subsequent
        // `onerror` fires during the auto-reconnect loop (which
        // can be frequent) are no-ops: we're already disconnected,
        // polling is already armed. Otherwise each onerror would
        // reset the 10s polling timer via `schedulePoll`'s
        // `clearPoll`, starving the fallback when reconnect attempts
        // fail faster than the interval.
        if (!liveConnected) return;
        liveConnected = false;
        store.getState().dispatch({ type: "liveDisconnected" });
        schedulePoll();
      };
    };

    const closeEs = (): void => {
      if (!es) return;
      const source = es;
      es = null;
      liveConnected = false;
      source.onopen = null;
      source.onmessage = null;
      source.onerror = null;
      try {
        source.close();
      } catch {
        // source may already be closed
      }
    };

    // ── Wake handler ────────────────────────────────────────────────
    // Visibility-change and `online` events fire the same flow: one
    // immediate catch-up fetch + a fresh EventSource if there isn't
    // one. EventSource's own auto-reconnect handles transient blips
    // while the tab stays visible; this path covers the cases where
    // we closed it ourselves (offline, hidden) or never opened it.

    const onWake = (): void => {
      if (cancelled) return;
      if (typeof document === "undefined" || document.visibilityState !== "visible") return;
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      visibilityRefetchPendingRef.current = true;
      void fetchChanges(liveConnected ? "live" : "polling");
      if (!es) openEs();
    };

    const onOffline = (): void => {
      if (cancelled) return;
      store.getState().dispatch({ type: "transportPaused" });
      // Close the EventSource so its auto-reconnect doesn't burn
      // battery trying to dial a server we can't reach. The polling
      // timer also short-circuits to paused while offline. A fresh
      // EventSource opens on the next `online` / visibility-change.
      closeEs();
    };

    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);
    window.addEventListener("offline", onOffline);

    openEs();

    return () => {
      cancelled = true;
      clearPoll();
      if (deltaDebounce) clearTimeout(deltaDebounce);
      closeEs();
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
      window.removeEventListener("offline", onOffline);
    };
    // Refs (`draftSavingRef`, `draftBaselineRef`, etc.) are
    // `RefObject<T>` instances with stable identity for the
    // lifetime of the component, so they don't need to be in deps
    // for the effect to read fresh values via `.current`. Listed
    // here only to satisfy `react-hooks/exhaustive-deps`.
  }, [submissionId, store, draftSavingRef, visibilityRefetchPendingRef, draftBaselineRef]);
}
