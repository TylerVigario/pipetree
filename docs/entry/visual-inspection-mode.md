---
implementedBy:
  - src/app/(dashboard)/submissions/[id]/entries/mainline-inspection.tsx
  - src/app/(dashboard)/submissions/[id]/entries/lateral-inspection.tsx
  - src/app/(dashboard)/submissions/[id]/entries/branch-inspection.tsx
  - src/app/(dashboard)/submissions/[id]/entries/shared.tsx
  - src/lib/submissions/entries/mainline-inspection.ts
  - src/lib/submissions/entries/lateral-inspection.ts
  - src/lib/submissions/entries/branch-inspection.ts
  - src/lib/infrastructure/pipe-tree/types.ts
stability: current
---

# Visual inspection mode

Operators can record a mainline, lateral, or branch inspection as **visual-only** — a from-the-surface assessment based on operator experience and intuition, with no crawler or push camera ever run through the line. The fields are identical to a camera-based inspection, but the data explicitly carries lower confidence: it's a judgment call, not a camera-confirmed observation.

## Why it exists

PG&E has determined that storm sewer is a lower-risk asset class than sanitary and has delegated the call on when storm needs a full inspection (crawler / push camera) to the operator. The new mode is how the operator records the result of that call when they choose a surface-only assessment: "I looked at this run, I know what these structures usually do, I'm calling it." The fields the operator fills in are real and useful (the line still has a length, the run still has access points, the operator has a professional read on its condition), but PMs need to know the underlying basis is experience rather than camera footage — otherwise the data inherits a confidence it doesn't have.

Without this mode, operators making surface-only calls today either skip the entry (data loss) or file it as if it were a camera inspection (false confidence). Visual mode is the explicit third path.

The mode is operator-declared. There is no "automatic" detection — the operator picks Camera or Visual when they start the inspection form.

## How visual data is captured

Different fields carry different rigor. The chip says "no camera" — it does *not* say "every number was estimated."

- **Distance**: required, obtained by a reasonably reliable means (walk wheel is typical). Not eye-estimated. The field validates and renders identically to camera-mode distance.
- **Access points (from/to)**: visually identified on site — same as camera mode, since operators see manholes / cleanouts / taps directly regardless of whether a crawler is run.
- **Result code**: operator's professional assessment based on surface-visible signals (settling, ponding, root intrusion at openings, etc.) and experience with the area. The values are the same as camera mode, but the basis for choosing among them is judgment, not crawler footage. PMs reading a visual entry should weigh `success` accordingly — it means "operator's read is that this run is fine," not "footage shows this run is fine."

## Data model

A single boolean column on each of the three inspection child tables:

```prisma
model MainlineInspection {
  // ...
  visualOnly Boolean @default(false)
}

model LateralInspection {
  // ...
  visualOnly Boolean @default(false)
}

model BranchInspection {
  // ...
  visualOnly Boolean @default(false)
}
```

Boolean rather than a `InspectionMethod` enum (`crawler` / `push_camera` / `visual`) because the only distinction that drives behavior today is "with-equipment vs visual." Migrating to an enum later is mechanical if push-camera-vs-crawler ever needs to matter independently.

Default `false`: pre-existing rows keep their original semantics (camera-based). No backfill required.

## Operator form

Inspection forms get a mode toggle as the first field at the top of the form, above System / From / To / Distance / Result. The toggle is a two-option pill, default **Camera**:

```text
┌──────────────────────────────────────────────────┐
│  Mainline inspection                             │
│                                                  │
│  Mode    [ Camera | Visual ]                     │
│  System  [ sewer  | storm  ]                     │
│  From / To / Distance / Result / ... (unchanged) │
└──────────────────────────────────────────────────┘
```

Why a pill at the top of the form and not a checkbox near `resultCode`:

- Visual isn't a *modifier* of a camera inspection — it's a different mode of inspection. A first-field pill says that; a checkbox tucked beside result code reads as a footnote.
- The mode shapes the operator's mental approach to the rest of the form (they're estimating, not transcribing). Surface that choice up-front, not after they've filled in fields.
- One control (`InspectionModePicker` in [`entries/shared.tsx`](../../src/app/(dashboard)/submissions/%5Bid%5D/entries/shared.tsx)) across all three pipe-type forms — operator gets one mental model.

Field visibility, validation, required-photo rules, and carryforward behavior all stay identical between modes in this first cut.

### Carryforward

`visualOnly` carries forward like any other inspection field per [`carryforward.md`](carryforward.md). Operators tend to do a stretch of one mode at a time (a morning of visual cleanup checks, then crawler inspections after lunch), so the per-session stickiness is a feature. The toggle is right there if the next entry needs to flip back.

## PM surface

### Entry-summary + entry-detail chip

Visual entries render a small `VISUAL` chip next to the entry-type label on:

- The submission editor's entry list (one-line summary)
- The entry detail page header
- Mainline tab + Addresses tab inline entry rows on the project page

The chip is the smallest possible mark. PMs scanning a list see immediately which entries are visual without the layout changing for entries that aren't. Tooltip on hover: "Surface-only inspection — no crawler or push camera was run. Distance measured (walk wheel); result and access points are operator judgment."

### Review tab

The Review tab's video-receipt checklist (per [`pm-review-process.md`](../pipe-tree/pm-review-process.md)) filters out visual entries. They never had video to receive, so leaving them on the checklist creates rows the PM can't ever check off.

This is the only behavioral coupling that ships in the same change as the data + form work. Everything else on the PM side reads visual entries the same way it reads camera entries.

## What's NOT in this round

These are reachable later without reshaping the data model:

- **Election preference.** Should a Camera inspection always win election over a Visual inspection in the same scope, regardless of `createdAt`? Today: no — newest wins, mode-blind. Worth revisiting once we see real PM behavior.
- **Photo requirement deltas.** Visual entries have no crawler footage, but the existing photo-category requirements (access-point photos, before/after work) still apply because they're about the *site*, not the *footage*. Could be relaxed per-mode later if operators report friction.
- **Auto-questionable on visual.** Forcing visual entries to start as `questionable` (so a PM must Accept them to count toward completion) would surface low-confidence data explicitly. Today: visual entries follow the same `resultCode` rules as camera. Open question for after we have usage data.
- **Mainline-completeness scoring.** Visual entries contribute edges and elect identically to camera entries. If PMs want a "topology-complete via real inspections only" view, that's a filter on the existing surface, not a model change.

## Specs touched by this change

- [`entry-form.md`](entry-form.md) — adds a header-level toggle to the three inspection forms. Field visibility tables don't change.
- [`entry-storage.md`](entry-storage.md) — `visualOnly` is a new column on the three inspection CTI children; everything else about the storage model is unchanged.
- [`entry-api-surface.md`](entry-api-surface.md) — `visualOnly` joins the typed `<pipeType>Inspection` POST/PATCH wire shape.
- [`carryforward.md`](carryforward.md) — `visualOnly` carries forward across new inspection entries within a session.
- [`pm-review-process.md`](../pipe-tree/pm-review-process.md) — Review tab video-receipt checklist filters out visual entries.

Specs NOT touched (intentional):

- [`election.md`](../pipe-tree/election.md) — election is mode-blind.
- [`addresses-topology-completeness.md`](../pipe-tree/addresses-topology-completeness.md) — visual entries form edges identically.
- [`photo-capture.md`](photo-capture.md) — photo requirements are about the site, not the footage; unchanged.
- [`result-code-semantics.md`](../pipe-tree/result-code-semantics.md) — result codes mean the same thing in both modes; questionable still means questionable.
