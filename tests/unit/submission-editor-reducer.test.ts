/**
 * Submission-editor reducer — deletion-tombstone + merge semantics.
 *
 * The reducer is the single source of truth for optimistic-deletion
 * suppression. These pin the contract the multi-device sync relies on:
 *  - a tombstone (`deletionPending`) suppresses a row from merge re-injection,
 *  - it clears ONLY when the merge's `deleted` channel confirms the removal
 *    (server causality) — never on poll cadence,
 *  - so an overlapping/older fetch carrying the row in `upserted` is filtered
 *    yet cannot prematurely clear the tombstone (the re-injection race),
 *  - `deletionSettled` drops the tombstone on rollback.
 */

import { describe, expect, it } from "vitest";
import { reducer } from "@/lib/submissions/editor-store/reducer";
import type { SubmissionState, SubmissionAction } from "@/lib/submissions/editor-store/types";
import type { LoadedEntry } from "@/lib/submissions/entries/load";

// Minimal fixtures — the reducer reads only `e.entry.id` / `d.id` / `a.id`.
const entry = (id: number): LoadedEntry =>
  ({ kind: "note", entry: { id } }) as unknown as LoadedEntry;
const draft = (id: number) => ({ id }) as unknown as SubmissionState["drafts"][number];

function state(over: Partial<SubmissionState> = {}): SubmissionState {
  return {
    entries: [],
    drafts: [],
    attachments: [],
    step: "entries",
    editingEntryId: null,
    draftEntryId: null,
    addingType: null,
    addingInitial: null,
    addingFormVersion: 0,
    transportStatus: "live",
    lastChangesSince: "2026-01-01T00:00:00.000Z",
    recentlyArrivedEntryIds: new Set(),
    remoteEntryIds: new Set(),
    seenEntryIds: new Set(),
    arrivalToast: null,
    activeConflict: null,
    error: null,
    pendingDeletions: { entries: new Set(), drafts: new Set(), attachments: new Set() },
    ...over,
  };
}

function merge(
  over: Partial<Extract<SubmissionAction, { type: "changesMerged" }>> = {},
): SubmissionAction {
  return {
    type: "changesMerged",
    entries: { upserted: [], deleted: [] },
    drafts: { upserted: [], deleted: [] },
    attachments: { upserted: [], deleted: [] },
    now: "2026-01-01T00:01:00.000Z",
    transport: "polling",
    ...over,
  };
}

const ids = (entries: LoadedEntry[]) => entries.map((e) => e.entry.id);

describe("reducer — deletion tombstones", () => {
  it("deletionPending adds a tombstone; deletionSettled (rollback) drops it", () => {
    const s1 = reducer(state(), { type: "deletionPending", scope: "entries", id: 7 });
    expect(s1.pendingDeletions.entries.has(7)).toBe(true);
    const s2 = reducer(s1, { type: "deletionSettled", scope: "entries", id: 7 });
    expect(s2.pendingDeletions.entries.has(7)).toBe(false);
  });

  it("a tombstoned entry in `upserted` is filtered out, and the tombstone is retained (not server-confirmed)", () => {
    const s = state({
      pendingDeletions: { entries: new Set([7]), drafts: new Set(), attachments: new Set() },
    });
    const next = reducer(s, merge({ entries: { upserted: [entry(7), entry(8)], deleted: [] } }));
    expect(ids(next.entries)).toEqual([8]); // 7 suppressed
    expect(next.pendingDeletions.entries.has(7)).toBe(true); // NOT cleared — absent from `deleted`
  });

  it("the tombstone clears only when the merge's `deleted` channel confirms it", () => {
    const s = state({
      entries: [entry(7)],
      pendingDeletions: { entries: new Set([7]), drafts: new Set(), attachments: new Set() },
    });
    const next = reducer(s, merge({ entries: { upserted: [], deleted: [7] } }));
    expect(ids(next.entries)).toEqual([]); // removed
    expect(next.pendingDeletions.entries.has(7)).toBe(false); // server-confirmed → cleared
  });

  it("the re-injection race is gone: two overlapping older fetches both fail to resurrect a tombstoned row", () => {
    // Models: delete X locally; two in-flight fetches (snapshots predating the
    // delete) each return X in `upserted`, neither in `deleted`.
    let s = state({
      pendingDeletions: { entries: new Set([7]), drafts: new Set(), attachments: new Set() },
    });
    s = reducer(s, merge({ entries: { upserted: [entry(7)], deleted: [] } }));
    expect(ids(s.entries)).toEqual([]); // filtered by fetch A
    expect(s.pendingDeletions.entries.has(7)).toBe(true); // tombstone survives A
    s = reducer(s, merge({ entries: { upserted: [entry(7)], deleted: [] } }));
    expect(ids(s.entries)).toEqual([]); // STILL filtered by fetch B — no zombie
    expect(s.pendingDeletions.entries.has(7)).toBe(true);
  });

  it("drafts follow the same contract (filtered while tombstoned, cleared by the `deleted` channel)", () => {
    // Draft 3 was discarded locally (removed + tombstoned), not still present.
    let s = state({
      pendingDeletions: { entries: new Set(), drafts: new Set([3]), attachments: new Set() },
    });
    s = reducer(s, merge({ drafts: { upserted: [draft(3)], deleted: [] } }));
    expect(s.drafts.map((d) => d.id)).toEqual([]); // re-injection suppressed
    expect(s.pendingDeletions.drafts.has(3)).toBe(true);
    // Finalize/discard both set the draft's removedAt server-side → it lands in
    // `deleted`, confirming + clearing the tombstone.
    s = reducer(s, merge({ drafts: { upserted: [], deleted: [3] } }));
    expect(s.pendingDeletions.drafts.has(3)).toBe(false);
  });

  it("entryDeleted removes the row without touching tombstones (the tombstone is set at initiation)", () => {
    const s = state({ entries: [entry(7), entry(8)] });
    const next = reducer(s, { type: "entryDeleted", entryId: 7 });
    expect(ids(next.entries)).toEqual([8]);
    expect(next.pendingDeletions.entries.size).toBe(0);
  });

  it("only submission-scope attachment deletes tombstone (entry/draft-scope can't be server-confirmed → no leak)", () => {
    const sub = reducer(state(), {
      type: "attachmentDeleted",
      scope: { kind: "submission" },
      attachmentId: 5,
    });
    expect(sub.pendingDeletions.attachments.has(5)).toBe(true); // confirmable via attachment_deleted

    const fromEntry = reducer(state({ entries: [entry(7)] }), {
      type: "attachmentDeleted",
      scope: { kind: "entry", entryId: 7 },
      attachmentId: 5,
    });
    expect(fromEntry.pendingDeletions.attachments.size).toBe(0); // no tombstone → no leak

    const fromDraft = reducer(state({ drafts: [draft(3)] }), {
      type: "attachmentDeleted",
      scope: { kind: "draft", draftId: 3 },
      attachmentId: 5,
    });
    expect(fromDraft.pendingDeletions.attachments.size).toBe(0); // no tombstone → no leak
  });
});

describe("reducer — carryforward provenance ledger", () => {
  it("a merge marks previously-unknown entries as remote", () => {
    const next = reducer(
      state({ entries: [entry(1)] }),
      merge({ entries: { upserted: [entry(1), entry(2)], deleted: [] } }),
    );
    expect(next.remoteEntryIds.has(2)).toBe(true); // arrived from elsewhere
    expect(next.remoteEntryIds.has(1)).toBe(false); // already known locally
  });

  it("the ledger is durable — it does NOT drain like the arrival glow", () => {
    let s = reducer(state(), merge({ entries: { upserted: [entry(2)], deleted: [] } }));
    s = reducer(s, { type: "arrivalGlowCleared", entryId: 2 });
    expect(s.recentlyArrivedEntryIds.has(2)).toBe(false); // glow drained
    expect(s.remoteEntryIds.has(2)).toBe(true); // ledger intact
  });

  it("draftFinalized un-marks (own-echo race: poll folds the entry in before the finalize response)", () => {
    // Poll echo arrives first → marked remote.
    let s = reducer(state(), merge({ entries: { upserted: [entry(9)], deleted: [] } }));
    expect(s.remoteEntryIds.has(9)).toBe(true);
    // Finalize response lands → proof of local authorship.
    s = reducer(s, { type: "draftFinalized", draftId: 3, entry: entry(9) });
    expect(s.remoteEntryIds.has(9)).toBe(false);
  });

  it("entryEdited un-marks — a local edit-save claims the entry into the operator's sequence", () => {
    let s = reducer(state(), merge({ entries: { upserted: [entry(4)], deleted: [] } }));
    expect(s.remoteEntryIds.has(4)).toBe(true);
    s = reducer(s, { type: "entryEdited", entry: entry(4) });
    expect(s.remoteEntryIds.has(4)).toBe(false);
  });

  it("entryDeleted removes the id from the ledger (hygiene)", () => {
    let s = reducer(
      state({ entries: [] }),
      merge({ entries: { upserted: [entry(5)], deleted: [] } }),
    );
    expect(s.remoteEntryIds.has(5)).toBe(true);
    s = reducer(s, { type: "entryDeleted", entryId: 5 });
    expect(s.remoteEntryIds.has(5)).toBe(false);
  });

  it("a server-confirmed delete cleans the ledger (no unbounded growth in long sessions)", () => {
    let s = reducer(state(), merge({ entries: { upserted: [entry(6)], deleted: [] } }));
    expect(s.remoteEntryIds.has(6)).toBe(true);
    // Another device deletes the entry — the merge's deleted channel
    // must clean the ledger, not just state.entries.
    s = reducer(s, merge({ entries: { upserted: [], deleted: [6] } }));
    expect(s.remoteEntryIds.has(6)).toBe(false);
  });
});
