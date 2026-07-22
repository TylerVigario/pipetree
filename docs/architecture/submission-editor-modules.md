---
implementedBy:
  - src/app/(dashboard)/submissions/[id]/submission-editor.tsx
  - src/app/(dashboard)/submissions/[id]/submission-helpers.ts
  - src/app/(dashboard)/submissions/[id]/use-change-stream.ts
  - src/app/(dashboard)/submissions/[id]/use-draft-entry-form.ts
stability: current
---

# Submission Editor Modules

Organization rule for `submission-editor.tsx`'s internals. Companion to [`entry-kind-modules.md`](entry-kind-modules.md) — that doc scopes the per-entry-kind extraction; this doc scopes the orchestrator's own decomposition.

## Principle

`submission-editor.tsx`'s role is **stateful orchestration**: own the React state, run the draft / conflict / optimistic-update flows, dispatch to per-kind components. Concerns that aren't intrinsically tied to that role move to siblings:

- **Pure data transforms** → a single `submission-helpers.ts` (carryforward, sibling derivation, payload shape transforms).
- **Self-contained subcomponents** → their own files (`entry-row.tsx`).
- **Self-contained stateful concerns with a narrow store surface** → their own hook files (`use-change-stream.ts`, `use-draft-entry-form.ts`). The Zustand store described in [`submission-editor-state.md`](submission-editor-state.md) is what made these extractions clean — both hooks read/dispatch through the store rather than depending on the orchestrator's React state directly, so the hook surface is just the store reference.

What stays inline: concerns that still depend on the orchestrator's local React state (conflict resolution, entry CRUD, the submit / header / tap-driven-start handlers) — extraction would just push that plumbing into a hook return without simplifying it.

## File layout

```text
src/app/(dashboard)/submissions/[id]/
  submission-editor.tsx          # orchestrator
  submission-helpers.ts          # pure transforms
  entry-row.tsx                  # entry row component
  ...existing siblings (entry-form.tsx, entries/, attachments-step.tsx,
     conflict-modal.tsx, entry-detail.tsx, entry-summary.tsx,
     entry-attachments.tsx, entry-picker-modal.tsx, submission-map.tsx,
     house-number-display.tsx, use-access-point-ids.ts, use-pipe-ids.ts,
     use-attachment-slot.ts, use-change-stream.ts, use-draft-entry-form.ts)
```

## What moves out

### `entry-row.tsx`

The `EntryRowImpl` function + its `React.memo`'d export (`EntryRow`). Self-contained — takes all its dependencies via props (`RenderEntryRowArgs`). The prop-shape interface moves with it. Any helpers used only by the row move with it too.

### `use-change-stream.ts`

The change-stream transport — **SSE-primary, with a 10s polling fallback** (the only code that reaches the network for submission state and the only code that translates network shapes into store actions). Owns the visibility/online pause conditions, the visibility-change immediate-refetch, the held-draft-baseline refresh, and the finalized-elsewhere detection. Reads/dispatches entirely through the Zustand store — no parent-state mirrors remain to bridge. See [`../entry/multi-device-editing.md`](../entry/multi-device-editing.md) for the wire contract and [`submission-editor-state.md`](submission-editor-state.md) § "Transport".

### `use-draft-entry-form.ts`

Draft auto-save lifecycle: 2s debounced timer, per-draft baseline driving field-level optimistic locking, 200/409/410 save handling. Shares `cancelledDraftIds` with `useChangeStream` so polling and finalize/discard stay coherent.

### `submission-helpers.ts`

Pure transforms with no React state — call sites span both the orchestrator and `entry-row.tsx`:

- `applyCarryforward(defaults: EntryFormState, entries: LoadedEntry[]): EntryFormState` — implements [`../entry/carryforward.md`](../entry/carryforward.md). One walk over prior entries with one switch on **source** kind.
- `deriveSiblingAccessPointIds(entries: LoadedEntry[]): SiblingAccessPointId[]` — sibling-entry AP id derivation; consumed by `mergeSiblings` in `entries/shared.tsx` via the orchestrator's `siblingAccessPointIds` prop drilled to per-kind Fields.
- `payloadWireBody(payload: SavedEntryPayload): Record<string, unknown>` — wire-shape projector. Its `payloadTypedChild` switch is private to the module.
- `AccessPointType` is now a Postgres enum — no DB row to map. Forms iterate `MAINLINE_ACCESS_POINT_TYPES` / `LATERAL_ACCESS_POINT_TYPES` from `src/lib/access-points/access-points.ts` and read display labels via `AccessPointTypeMeta[t].label`.
- `SiblingAccessPointId` type — shared by `submission-editor.tsx`, `entries/shared.tsx` (in `mergeSiblings`), and every per-kind `<Kind>Fields` that propagates it as a prop. Lives here to break the implicit `entries/shared` ↔ `submission-editor` cycle that existed when the type was exported from the orchestrator.

## What stays inline

`submission-editor.tsx` keeps:

- All React state declarations + refs that aren't already absorbed by the Zustand store or one of the extracted hooks.
- **Entry CRUD**: `addEntry`, `updateEntry`, `deleteEntry`, `moveEntry`, `cancelledEntryIds`. Tightly coupled to optimistic-update + conflict-modal flow; extracting would just re-import the same plumbing.
- **Conflict resolution**: `resolveConflict`, `activeConflict` state. Small enough that a hook surface would be wider than what it saves.
- **Submit + header + tap-driven starts**: `handleSubmitLog`, `saveHeader`, `startLateralFromTap`, `startBranchInspection`.
- The edit-mode `initial` switch (per [`entry-kind-modules.md`](entry-kind-modules.md)).
- The detail/summary render switches (already dispatch to extracted components in `entry-detail.tsx` / `entry-summary.tsx`).
- The JSX render of the editor shell (header, tabs, entries list, attachments, modals).
- `LiveDot` (small, used only here).

## What this spec does not introduce

- No change to the editor's external API (props, server endpoints, draft save format).
- No restructuring of the per-kind dispatch — that's [`entry-kind-modules.md`](entry-kind-modules.md)'s domain.
- No restructuring of the state shape itself — that's [`submission-editor-state.md`](submission-editor-state.md)'s domain (Zustand store + reducer).
- No subdirectory for orchestrator helpers or hooks. Single sibling files; deeper hierarchy is a follow-up question only if files grow unwieldy.

## Adding a new orchestrator concern

1. Pure data transform with no React state? → add to `submission-helpers.ts`.
2. Self-contained subcomponent (no closure over the orchestrator's state)? → its own file.
3. Self-contained stateful concern that interacts with the editor only through the Zustand store? → its own hook file (`use-<concern>.ts`).
4. Otherwise (still depends on the orchestrator's local React state) → add to `submission-editor.tsx`. As more state migrates into the store, more concerns will qualify for step 3.

If the orchestrator grows past where it is post-split, revisit — not addressed in this spec.
