---
implementedBy:
  - src/app/(dashboard)/submissions/[id]/entries/
stability: current
---

# Entry Kind Modules

Organization rule for the submission editor's per-entry-kind UI code. Defines where each entry kind's form fields, form-state type, defaults, serializer, and edit-mode initializer live, and how the orchestrator (`entry-form.tsx` / `submission-editor.tsx`) references them.

Each entry kind's UI code lives alongside the rest of that kind in its own module, not interleaved with the other 19 inside the orchestrators. The orchestrators (`entry-form.tsx`, `submission-editor.tsx`) stay focused on dispatch — switches over `kind` resolve to per-kind functions and components imported from `entries/<kebab>.tsx`. No registry, no flag table, no generic processor.

Companion to [`../entry/entry-form.md`](../entry/entry-form.md) (functional spec for the form itself — what fields each kind shows, defaults, required rules). This doc is the **organization** rule, not the form contract.

## Principle

**Per-kind code lives in per-kind files. Switches over entry kind stay explicit.**

Per-kind cases are not redundant logic; they are divergent state properly represented by distinct typed constructions. Collapsing them behind shared helpers or a generic dispatcher trades type safety + clarity for modest line reduction.

**Explicitly rejected:**

- Registry-driven generic processor (`HANDLERS[kind].serialize(state)`). Hides 20 cases behind one line, breaks TypeScript discriminated-union narrowing, forces every per-kind difference into flag tables, hides per-kind specifics behind indirection.
- Shared "map tap" / "replace taps" helpers for cases that differ per tap kind.
- Per-kind configuration object with capability flags (`hasAddress`, `hasBranches`, etc.) feeding a generic builder.

**Chosen:**

- Each kind gets a file at [`src/app/(dashboard)/submissions/[id]/entries/<kind>.tsx`](../../src/app/(dashboard)/submissions/[id]/).
- That file owns the kind's state type, `<Type>Fields` component, defaults, serialize body, and edit-mode initializer.
- Orchestrator switches stay as 20-case switches with one-line bodies calling into the per-kind module.

See memory note `feedback_structural_similarity_not_duplication.md` for the underlying principle.

## File layout

```text
src/app/(dashboard)/submissions/[id]/
  entries/
    shared.tsx                 # cross-kind primitives (see below)
    mainline-inspection.tsx
    lateral-inspection.tsx
    branch-inspection.tsx
    customer-access.tsx
    mainline-jetting-request.tsx
    mainline-jetting.tsx
    lateral-jetting-request.tsx
    lateral-jetting.tsx
    branch-jetting-request.tsx
    branch-jetting.tsx
    lateral-cleaning.tsx
    branch-cleaning.tsx
    lateral-cleanout-request.tsx
    branch-cleanout-request.tsx
    lateral-cleanout-install.tsx
    branch-cleanout-install.tsx
    traffic-control-request.tsx
    repair-request.tsx
    note.tsx
    address-note.tsx
  entry-form.tsx               # orchestrator
  submission-editor.tsx        # orchestrator
```

One file per kind. Kebab-case file names matching the server-side twin at [`src/lib/submissions/entries/<kind>.ts`](../../src/lib/submissions/entries/).

`entries/shared.tsx` holds the small set of primitives every per-kind file imports. Mirrors the server-side [`src/lib/submissions/entries/shared.ts`](../../src/lib/submissions/entries/shared.ts) convention (server-side is `.ts` because it has no JSX; client-side is `.tsx` because it contains the tap-list components). Concrete contents are listed in **What stays in the orchestrator** below — anything called by ≥2 kind files moves here, anything called by exactly one kind moves into that kind's file.

## What each per-kind file exports

Every per-kind module exports these five, and only these five, at the module boundary:

```ts
// 1. Kind-specific form-state type — the discriminated-union member.
export interface MainlineInspectionForm {
  kind: "mainlineInspection";
  /* typed fields mirroring MainlineInspectionInput, with UiNumber /
     UiAddress wrappers where the form holds in-progress state */
}

// 2. Default state for a freshly-added entry of this kind. Pure
// defaults — no prior-entries context. Carryforward stays in the
// orchestrator (see "What stays in the orchestrator" below).
// Called from entry-form.tsx getEntryDefaults() switch.
export function getMainlineInspectionDefaults(): MainlineInspectionForm;

// 3. Form-state → wire payload. Throws FormError on missing required.
// Called from entry-form.tsx serialize() switch.
export function serializeMainlineInspection(
  s: MainlineInspectionForm,
): SavedEntryPayload;

// 4. Loaded server entry → form-state. Called from
// submission-editor.tsx edit-mode initial switch when the user
// opens an entry for edit.
export function mainlineInspectionToFormInitial(
  entry: LoadedEntryByKind<"mainlineInspection">,
): MainlineInspectionForm;

// 5. Fields JSX. Rendered from entry-form.tsx render switch.
export function MainlineInspectionFields(props: {
  state: MainlineInspectionForm;
  setState: (next: MainlineInspectionForm) => void;
  /* plus shared lookup / access-point-types props the fields consume */
}): React.JSX.Element;
```

Naming pattern: `<kind><Concern>` for functions, `<Kind>Fields` for the component. Kind is PascalCase in identifiers, kebab-case in filenames.

Types imported from the kind's server-side twin (`src/lib/submissions/entries/<kind>.ts`) where applicable (e.g., `MainlineTapInput`, `MainlineInspectionInput`). No new server/client shared types introduced by this split.

## What stays in the orchestrator

`entry-form.tsx` keeps:

- The `EntryFormState` discriminated-union assembly — unions each per-kind `<Type>Form` interface imported from its module.
- The `serialize()`, `getEntryDefaults()`, and render switches — every switch has all 20 cases with one-line bodies.
- The main `EntryForm` React component — props, state wiring, photo config, draft-save debounce, submit handler.

`submission-editor.tsx` keeps:

- All polling, conflict resolution, draft lifecycle, optimistic-update logic.
- `applyCarryforward(defaults, entries)` — one walk over prior entries with one switch on **source** kind, populating shared accumulators. Inverting this into per-target-kind walks (which the per-kind defaults shape would invite) means 20 walks instead of 1 and forces every per-kind module to know about every source kind. Stays orchestrator-shared.
- The edit-mode `initial` switch — 20 one-line cases each calling `<kind>ToFormInitial(entry)` imported from the per-kind module.
- The detail/summary render switches — dispatch to extracted `<Type>Detail` / `<Type>Summary` components in [`entry-detail.tsx`](../../src/app/(dashboard)/submissions/[id]/entry-detail.tsx) and [`entry-summary.tsx`](../../src/app/(dashboard)/submissions/[id]/entry-summary.tsx).

`entries/shared.tsx` holds the cross-kind primitives:

- Type aliases consumed by every per-kind state shape: `UiNumber`, `UiAddress`.
- Form-state field helpers: `applyAddressSelection`.
- Generic input components: `TextField`, `NotesField` — labelled-input/textarea wrappers used by most kinds.
- Domain pickers: `SystemPicker`, `DirectionPicker`, `ContinuationToggle`, `ResultCodePicker`, `AdditionalDepthInfo` — pill-bar / toggle UI for sewer/storm, upstream/downstream, continuation flag, pass/review/fail, and the collapsible depth-from/depth-to pair.
- Resolution + cleanout selects: `JettingResultSelect` (Cleared / Still Blocked / Partial — distinct from `ResultCodePicker` because jetting/cleaning result vocabulary diverges from inspection result vocabulary), `CleaningMethodSelect` (DB-driven method dropdown), `JettingFlagsRow` (DW / Plug req / Plug used checkbox row), `SurfaceTypeSelect` (DB-driven surface dropdown for cleanout-request dig location).
- Address composer: `AddressBlock` plus its `AddressBlockChange` payload type — the `AddressInput` wrapper that emits address + building as a single update so the inspection callers don't fire two stale-closure setStates.
- Tap list components: `MainlineTapList` (mainline-inspection only), `BranchTapList` (lateral + branch inspection). Cross-kind even when one component fronts a single kind, because the `UiMainlineTap` / `UiBranchTap` types and serializer halves cross-cut several kinds.
- AP/ID suggestion hooks: `useApSuggestions`, `useLateralBranchSuggestions` — call into `useAccessPointIds` / `usePipeIds` with the right scope per inspection kind.
- AP-type filter helpers: `filterBySystem` (sewer-vs-storm narrowing), `mergeSiblings` (cross-entry sibling-id merge into the suggestion list).
- Validation primitives used by every serializer: `FormError`, `requirePropertyId`, `requireNumber`, `optionalNumber`.
- `propertyToAddress` — called from both `applyCarryforward` (orchestrator-side) and the per-kind edit-mode initializers. Lives in shared.tsx; both sides import.

External shared components (`AddressInput` from `@/components/ui/address-input`) are imported directly by per-kind files — already external, no shared.tsx hop needed.

**Rule of thumb:** if a helper or component is used by only one kind, it lives in that kind's file. If two or more kinds use it, it lives in `entries/shared.tsx`. If shared.tsx bloats further, revisit — not addressed in this spec.

## Switch shape

```ts
// entry-form.tsx — serialize switch
switch (s.kind) {
  case "mainlineInspection":
    return serializeMainlineInspection(s);
  case "lateralInspection":
    return serializeLateralInspection(s);
  case "branchInspection":
    return serializeBranchInspection(s);
  case "customerAccess":
    return serializeCustomerAccess(s);
  // ...17 more one-line cases
}
```

Every kind has an explicit case. No `default:` branch. A missing case is a TypeScript exhaustiveness error via the discriminated union.

Same shape for `getEntryDefaults()`, `toFormInitial()`, and the render switch. The render switch resolves to the per-kind `<Type>Fields` component:

```ts
switch (state.kind) {
  case "mainlineInspection":
    return <MainlineInspectionFields state={state} setState={setState} {...sharedProps} />;
  case "lateralInspection":
    return <LateralInspectionFields state={state} setState={setState} {...sharedProps} />;
  // ...
}
```

## Adding a new entry kind

1. Create `entries/<kind>.tsx` with the five required exports.
2. Add the new `case` to each orchestrator switch — each case is one line.
3. Add the new kind to the `EntryFormState` union assembly.
4. Everything else (wire validation, DB schema, API routes) follows the existing server-side conventions documented in [`../entry/entry-storage.md`](../entry/entry-storage.md) and [`../entry/entry-api-surface.md`](../entry/entry-api-surface.md).

No other file edits in the orchestrators. TypeScript exhaustiveness flags any missed switch.

## What this spec does not introduce

- No `HANDLERS` / `ENTRY_KIND_HANDLERS` / `ENTRY_REGISTRY` lookup table.
- No generic processor that reads per-kind metadata and dispatches.
- No per-kind configuration object with capability flags.
- No shared "map tap" / "replace taps" helpers for per-kind data shapes — each kind's serializer constructs its own wire payload inline.
- No change to server-side code, API routes, or DB schema.
- No per-kind carryforward: stays as one orchestrator-side walk over prior entries with one switch on source kind. See "What stays in the orchestrator".
- No shared-primitives **subdirectory**. A single `entries/shared.tsx` file (mirrors the server twin); a deeper hierarchy is a follow-up question only if shared.tsx grows unwieldy.

The rejected items were considered in the original audit that preceded this spec and determined to trade type safety and clarity for modest line reduction. See memory `feedback_structural_similarity_not_duplication.md`.
