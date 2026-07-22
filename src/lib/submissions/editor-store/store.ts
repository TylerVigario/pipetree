"use client";

/**
 * Submission editor store factory + context. Each mounted editor
 * creates its own Zustand store (per-instance, not global) so two
 * open submission tabs don't share state. Children access the store
 * via React context — the context value IS the bound `useStore`
 * hook, not a state object.
 *
 * Spec: `docs/architecture/submission-editor-state.md` § "Store" + "Hook
 * surface".
 */

import { createContext, useContext } from "react";
import { createStore, useStore } from "zustand";
import type { StoreApi } from "zustand";
import { reducer } from "./reducer";
import type { SubmissionAction, SubmissionState } from "./types";

/** Store shape exposed to consumers. State fields plus the single
 *  `dispatch` method that runs all mutations through the reducer. */
export interface SubmissionStore extends SubmissionState {
  dispatch: (action: SubmissionAction) => void;
}

/** Create a fresh store bound to a specific submission's initial
 *  state. Returns a vanilla Zustand store API — pair with
 *  `useStore(store, selector)` from React, or `store.getState()` /
 *  `store.subscribe(...)` from non-React code (the sync hook). */
export function createSubmissionStore(initial: SubmissionState): StoreApi<SubmissionStore> {
  return createStore<SubmissionStore>((set) => ({
    ...initial,
    dispatch: (action: SubmissionAction) =>
      set((current) => {
        const next = reducer(current, action);
        // Reducer returns the same reference when nothing changed —
        // Zustand's set short-circuits identity-equal returns. No-op
        // is free.
        return next === current ? current : next;
      }),
  }));
}

/** Context for sharing the per-instance store down the editor's
 *  component tree. The value is the store itself; children call
 *  `useStore(store, selector)` against it. */
export const SubmissionStoreContext = createContext<StoreApi<SubmissionStore> | null>(null);

/** Read the store from context. Throws if no provider is mounted —
 *  the hook should never run outside the editor surface. */
export function useSubmissionStoreApi(): StoreApi<SubmissionStore> {
  const ctx = useContext(SubmissionStoreContext);
  if (!ctx) {
    throw new Error("useSubmissionStoreApi must be used inside a SubmissionStoreContext.Provider");
  }
  return ctx;
}

/** Subscribe to a slice of the store. Re-renders only when the
 *  selected value changes (Zustand v5 uses `Object.is`). For
 *  object-returning selectors, wrap the selector with
 *  `useShallow` from `zustand/shallow` at the call site, e.g.
 *  `useSubmissionState(useShallow((s) => ({ a: s.a, b: s.b })))`. */
export function useSubmissionState<T>(selector: (state: SubmissionStore) => T): T {
  const store = useSubmissionStoreApi();
  return useStore(store, selector);
}

/** Convenience — returns `dispatch` without re-subscribing on every
 *  state change. Stable reference for the lifetime of the store. */
export function useSubmissionDispatch(): (action: SubmissionAction) => void {
  const store = useSubmissionStoreApi();
  return store.getState().dispatch;
}
