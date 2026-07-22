---
implementedBy:
  - src/app/(dashboard)/projects/[id]/addresses/[propertyId]/page.tsx
  - src/app/(dashboard)/projects/[id]/pipe-tree-view.tsx
stability: mixed
---

# Address Detail Page

> **Status: mixed — this spec describes the intended structure; the shipped page diverges in several ways, full reconciliation pending:**
>
> - The live page is **tabbed** (Inspections / Details / Activity / Photos), not the flat numbered sections below.
> - The issue chips + section render **synthesis-layer ActionItems** (see [`action-items.md`](action-items.md)), not the per-kind diagnostic groups described here.
> - There is **no pipe-tree visualization** on the page yet.
> - Only **Accept / Reject** are inline (via `LateralDetail` / `BranchDetail`); Elect / Edit / Flag are not built as inline buttons.
>
> Treat the sections below as target intent until that reconciliation lands.

Per-address drill-down within a project. The addresses tab on the project detail page lists and filters; this page is where one address gets investigated and acted on. Mainline segment detail is a sibling concern — see [`mainline-completeness.md`](mainline-completeness.md) for that surface (TBD).

## Purpose

One address, one screen. Surfaces:

- **Current state** — completion verdict and the error states behind it
- **Composition** — laterals, branches, building roster, mainline taps that declared this address in scope
- **History** — every elected and non-elected entry, in chronological context, with notes and audit events
- **Visualization** — pipe-tree diagram for spatial orientation
- **Actions** — PM actions (accept / elect / edit / reject / flag) inline where the entry lives

The addresses tab still owns the "what addresses need work today" question. This page owns "what's the story at this address."

## URL routing

`/projects/[projectId]/addresses/[propertyId]`

`propertyId` is the integer FK to the `Property` row. Building, lateralId, and branchId are NOT part of the URL — multi-building addresses surface in the Composition section and individual laterals/branches anchor in-page. Property is project-scoped, so the id is unique within the project URL prefix.

## Page sections

Listed top-to-bottom. Section ordering is iterable; the data each section reads is not.

### 1. Header

- Address line: `3304 W Tiger Ave` (+ building name when present).
- Status verdict: `Done` / `In progress` / `Blocked` with the same tone the addresses tab uses. **Suppressed entirely for NR addresses** — work-completion doesn't apply, so a "Done / In progress" framing would mislead. NR addresses render obligation prominently (see next bullet) and omit the verdict badge.
- Obligation level: Full / PL / NR (with the strictest-wins indicator if multi-tap). For NR addresses this is the **primary** header element — "Not Requested — out of scope" is the headline. Data-integrity diagnostics (unlinked / conflicting declarations) still surface below even on NR addresses, since those are obligation-independent.
- Quick metadata: project name, mainline tap source, last-touched date.

### 2. Diagnostic group + sidecar chip strips

Mirrors the project detail page's row chip treatment so the visual language matches across the two PM surfaces (see [`project-detail-page.md`](project-detail-page.md) "Diagnostic chip collapse"). Two separate strips:

- **Diagnostic group chips** — one chip per non-empty PM-action-equivalence group from the six-group taxonomy (`Conflicting`, `Unlinked`, `Reach failure`, `Continuation issue`, `Not inspected`, `Pending review`). Severity-colored leading dot (worst-of within the group). Each chip's count = sum of collapsed kind counts; tooltip enumerates the underlying kinds. Click → scrolls to / filters the Issues section (section 8) by that group.
- **Sidecar action chips** — separate strip for open `cleanout_request`, `jetting_request`, qualifying `customer_access` escalation. Each chip carries its own count + photo count where applicable. Click → scrolls to / filters the Activity section by that sidecar action.

### 3. Composition

Three structural facets of "what exists at this address." All three feed the rule checks but each has its own audience question.

**Building roster** — one row per building per [`addresses-topology-completeness.md`](addresses-topology-completeness.md) rule 1:

- Building name (or "default" for the implicit unnamed)
- F-reach status (reached / not reached)
- Which lateral or branch reached it (link to the segment in section 5)

**Mainline source** — every mainline tap that declared this address in scope:

- Mainline segment key (`MH 100 → MH 101`) with link to the mainline segment view
- Tap obligation level (Full / PL / NR)
- The lateralId(s) the tap announces

When multiple taps disagree on obligation, the strictest-wins note appears here.

**Connected addresses** — cross-address branch relationships, both directions:

- **Outbound:** branches hosted on this address's laterals whose destination is elsewhere. Link to each destination's detail page.
- **Inbound:** branches hosted on another address's lateral whose destination is this one. Link to each parent's detail page.

Cross-address branches break the assumption that an address's pipe story stays at the address. Surfacing both directions makes the topology investigable from either end.

### 4. Pipe tree visualization

Diagrammatic render of the address's derived pipe tree:

- Mainline tap point at one end
- Laterals branching off
- Branches branching off laterals (including inbound cross-address branches)
- Terminals (F / CAP / PL) at the leaves
- Color/marker encoding for status (success / questionable / failed / unpaired continuation / etc.)

Source: the route derivation in [`addresses-topology-completeness.md`](addresses-topology-completeness.md) "Route derivation" section. Display is a separate concern; spec defines the data shape, not the rendering.

### 5. Laterals + branches

One block per local lateral. Under each lateral block, render every branch whose chain roots at that lateral — direct, sub-branch, sub-sub-branch, any depth — flat at the same visual level. Chain depth is a data-model concept; the UI doesn't reflect it.

The grouping is a render-time composition: the query layer ships `AddressStatus.branches` as a flat list of every branch physically at the address. The address detail page groups them by `chainRoot(branch).lateralId` for display. Under address-first modeling (see [`addresses-laterals-branches.md`](addresses-laterals-branches.md) "Query-layer data shape — address-first"), branches aren't structurally attached to laterals — the UI just groups them that way because operators/PMs think per-lateral within an address.

Each lateral block shows:

- Lateral header: `L1` + building tag + status
- Elected segments with their segment-key (`M → F`, `CO 1 → F`, etc.), distance, result, operator, date
- Per-segment errors from [`continuation-pairing.md`](continuation-pairing.md): unpaired continuation, all attempts failed
- **Every branch whose chain roots at this lateral**, flat (direct + sub + deeper). Filtered from `AddressStatus.branches` by chain-walk equality.
  - Branch row: `B1` + destination address (for branches whose destination differs from their parent's address — i.e. outbound cross-address branches) + building tag + status
  - Elected branch segments
  - Per-segment errors
- Action buttons inline at the entry level: Accept / Elect / Edit / Reject / Flag

**Inbound cross-address branches** — branches at this address whose parent inspection lives at another property (`branch.declaringTaps.every(t => t.parentPropertyId !== addr.property.id)`) — can't group under any local lateral. Render them as their own block outside the per-lateral grouping: each row shows the branch entry, segments, errors, and a link to the parent inspection's address. Same `BranchStatus` shape as the grouped ones; different placement because there's no local lateral to host them.

**Unlinked branches** — `addr.branches.filter(b => b.status === "unlinked")` — get a separate block outside the per-lateral grouping (no chain to group under). Sub-categorized by diagnostic kind (`branch_unlinked_direct` / `branch_unlinked_transitive` / `branch_unlinked_rootless_chain`) so PMs see which resolution path applies.

### 6. History

Two complementary surfaces:

- **Entry history** — every entry ever recorded for this address (elected + non-elected, including QC-rejected, in chronological order). Lets PMs trace "we tried this segment 4 times, here's why each failed."
- **Audit log** — QC actions, election changes, edits, accepts, rejects, with timestamps and the acting user.

### 7. Photos

Gallery of photos attached to entries at this address. Grouped by entry, ordered chronologically. Click-through opens the photo viewer.

## What stays on the addresses tab

The drill-down doesn't replace the tab. The tab keeps:

- Filterable list of addresses with status, action tags, building roster summary
- Aggregate stats (X done / Y total)
- Project-level orphan summary

The tab is where you decide which address to look at; this page is where you look at one.

## What lives here vs. an entry detail page

PM actions on a single entry (Accept, Reject, Edit) happen inline on this page. There's no separate "entry detail page" planned — entries are too granular to warrant their own URL, and the address detail page already shows them in context.

The submission editor still owns operator-side editing (an operator unlocks their submission and edits the entry there). Address detail is a PM/read-side surface.

## Out of scope

- **Mainline segment detail page** — separate, follows once this pattern is proven
- **Direct edit forms for non-PM actions** — operators edit via the submission editor; this page surfaces but doesn't duplicate that flow
- **Photo upload** — read-only here; uploads happen during the submission flow
