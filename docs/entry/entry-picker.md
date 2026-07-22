---
implementedBy:
  - src/app/(dashboard)/submissions/[id]/entry-picker-modal.tsx
stability: current
---

# Entry Picker

The picker is the kind-selection surface in the submission editor —
how operators choose which of the 20 typed entry forms to open.
Picker scope ends the moment a kind is chosen; the form that mounts
next is unchanged.

Companion to:

- [`entry-form.md`](entry-form.md) — the 20 typed forms the picker
  routes into. Kind taxonomy + grouping originate there; this doc
  doesn't redefine them.
- [`carryforward.md`](carryforward.md) — applied on form mount,
  not by the picker.

## Why a modal

The picker is a brief modal interaction — pick one of N, return.
An inline expand-below panel pushes the entry list down for a
choice that gets dismissed within seconds, costing scroll position
on a long submission. A modal floats over the editor, leaves the
list intact, and closes cleanly back to it.

## Container

Responsive. **Centered modal on desktop, bottom sheet on
mobile/tablet.** Operators run the editor in the field on phones
and tablets; a bottom sheet keeps actions in the thumb arc. Same
component, viewport breakpoint controls the shell, content
identical.

## Layout

**Flat grid of all 20 typed entry kinds.** No two-step "concept
then pipe-flavor" drilldown — two-step adds a tap to every entry
creation, which compounds across an operator's daily volume. Flat
keeps every kind one tap away. Pipe-flavor variants
(mainline/lateral/branch jetting, etc.) sit adjacent within their
group so the eye can compare them.

Group order: **Inspection → Request → Resolution → Note.** All
groups expanded — collapsing buys nothing for ~20 kinds and costs an
extra interaction. Narrowing is handled by search, not by a
personalized shortcut row: there is **no recents/most-used strip**.
Static grouping + search keeps the surface predictable (the same kind
is always in the same place) and avoids per-user client state.

## Visual treatment

Each kind card carries an icon plus a kind-tinted background.
Suggested hue families (frontend-design picks the exact palette,
muted per `feedback_muted_colors`):

- Inspection — blue
- Request — amber
- Resolution — green
- Note — neutral gray

Pipe-flavor variants share the kind hue and vary by **icon
detail** (solid trunk = mainline, branching line = lateral,
forked = branch). Card sizing is uniform across the grid; color
and icon do the differentiation work, not size.

## Search

Single text input pinned to the modal header. **Live substring
filter** across entry-type labels — typing `jet` collapses the
grid to the six jetting variants. **Autofocus on desktop only;**
mobile autofocus pops the keyboard over the picker, which is
hostile when the operator wanted to tap.

Down-arrow from the search input moves focus into the first grid
cell so keyboard users flow input → grid without a Tab.

## Keyboard

Standard modal nav: **arrow keys move grid focus, Enter picks the
focused kind, Esc closes** the modal without picking. No letter
shortcuts — clutter for 20 items, and operators picking by
keyboard will type into search anyway.

## Trigger + cancel

The existing **"Add Entry" button opens the modal** in place of
toggling the inline panel. Modal close (Esc, backdrop tap, or X)
**cancels the picker only.** If the operator picks a kind, the
modal closes and the chosen entry form mounts inline below the
list — same `createDraftEntry` flow as today
([`submission-editor.tsx`](../../src/app/(dashboard)/submissions/[id]/submission-editor.tsx)).

## Out of scope

- The 20 typed entry forms themselves — see
  [`entry-form.md`](entry-form.md).
- Carryforward applied on form mount — see
  [`carryforward.md`](carryforward.md).
- Photo capture inside an open form — see
  [`photo-capture.md`](photo-capture.md).
