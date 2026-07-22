---
implementedBy:
  - src/app/(dashboard)/projects/[id]/page.tsx
  - src/app/(dashboard)/projects/[id]/addresses-tab.tsx
  - src/app/(dashboard)/projects/[id]/mainline-tab.tsx
  - src/lib/addresses/diagnostic-labels.ts
stability: mixed
---

# Project Detail Page

The project-level review surface. Lists addresses and mainline segments for one project, surfaces typed diagnostics directly, and lets PMs triage from the list view without drilling in for routine cases. The address detail page (see [`address-detail-page.md`](address-detail-page.md)) handles single-address investigation; this page handles the across-the-project picture.

## Purpose

Two questions, one page:

- **Addresses tab** — "which addresses need work, and why?"
- **Mainline tab** — "which segments need work, and why?"

Both tabs render directly from the unified `Status<V, K>` shape emitted by the query layer (see [`status-diagnostics.md`](status-diagnostics.md)). No client-side re-derivation of which lateral / branch / segment belongs where; the server is the single source of truth.

## URL routing

`/projects/[projectId]?tab=<tabKey>`

Tab keys: `overview` (default), `mainline`, `addresses`, `review` (PM+ only). This spec covers `addresses` and `mainline`. There are **no separate `map` / `completion` tabs** — the completion rollup + Google-pin map fold into `overview` (and the per-address map into the Addresses tab).

In-tab controls (search, filter group, sort, page) also persist in the URL query — `?q=…&filter=…&sort=…&page=…` — so a refresh, a shared link, or browser back/forward restores the view; default values are omitted from the query. The value is read live from `useSearchParams` and written via `window.history.replaceState(null, …)` — the form Next's App Router integrates with, so the URL updates (and re-syncs `useSearchParams`) with no server refetch per change while keeping back/forward coherent. See `src/app/(dashboard)/projects/[id]/use-url-filter-state.ts`. `replaceState` (not `pushState`) is deliberate — filter changes don't stack the back button. Each tab validates its params against its own value set, so a value meaningful on one tab can't leak onto another.

## Architectural rules

Three load-bearing rules. Violating any of them is the symptom that this page has slipped out of sync with the query layer.

### 1. Server is the source of truth

The query layer in `src/lib/infrastructure/pipe-tree/` emits the canonical `AddressStatus[]` and `MainlineSegmentStatus[]`. Everything the page renders — verdicts, diagnostics, branches, segments, taps — comes from those shapes. The page does NOT re-derive which branch belongs to which address, which lateral hosts which branch, or which diagnostic applies where.

### 2. Full status payloads cross the server/client boundary

The serialized projection used by the client carries the full `AddressStatus` and `MainlineSegmentStatus` shapes — not slim "counts only" subsets. That includes:

- `addr.diagnostics: Diagnostic<AddressDiagnosticKind>[]` (full list, not just counts)
- `addr.laterals: LateralStatus[]`
- `addr.branches: BranchStatus[]` (flat, every branch this address owns by any of the four routes — local / inbound / outbound / tap-declared)
- `addr.buildings: BuildingStatus[]`
- Same for mainline: `seg.diagnostics`, `seg.entries`, `seg.taps`

Slim payloads were the seam that produced the address-tab-shows-zero-branches-but-tags-claim-two bug (170 Spec Way). Carry the full shape.

### 3. No shape adapters

`deriveAddressGroups()` in `pipe-tree-view.tsx` is **deleted**. It chained branches by `chainRootLateralKey` client-side, which:

- Drops branches with `chainRootLateralKey === null` (rootless chain — `branch_unlinked_rootless_chain`)
- Drops branches whose chain root is on another address's lateral and was never serialized
- Re-implements routing the server already did

Replacement: the client iterates `addr.branches[]` directly and reads each `BranchStatus`'s ownership from its own fields (e.g. `branch.property.id === addr.property.id` → local destination; `branch.declaringTaps[*].parentPropertyId !== addr.property.id` → inbound). No bucketing required for display — the address-detail "group by chain-root lateral" presentation is a render-time grouping, not a structural lookup.

## Diagnostic kinds drive the UI

Every error state on either tab is a typed diagnostic kind from [`status-diagnostics.md`](status-diagnostics.md). The PM-action mapping per kind comes from the resolution table in [`pm-review-process.md`](pm-review-process.md). The shape is two layers: `status: VerdictCore` is the single-glance summary; `diagnostics[]` is the actionable detail. No intermediate PM-action taxonomy.

### Cleanout / jetting requests are NOT diagnostics

Cleanout-requested and jetting-requested are sidecar action records, not pipe-tree topology errors. They live in `getProjectActions()` and surface as their own row chips (separate from diagnostic chips), with their own filter category. The page renders both: typed diagnostics on one chip strip, sidecar actions on another. Don't conflate them.

### Filter chips are kind groups

Filter chips on both tabs select over diagnostic kinds (or curated kind groups), not derived tags. Initial groupings (subject to UX iteration):

| Group label                  | Kinds matched                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------ |
| **All**                      | (no filter)                                                                                      |
| **Done**                     | `status === "complete"` and zero diagnostics                                                     |
| **Pending review**           | Any diagnostic with `resolver === "pm"`                                                          |
| **Reinspection needed**      | Any diagnostic with `resolver === "operator"`                                                    |
| **Unlinked**                 | `lateral_unlinked`, `branch_unlinked_direct`, `branch_unlinked_transitive`, `branch_unlinked_rootless_chain` |
| **Conflicting declarations** | `lateral_conflicting_declarations`, `branch_conflicting_declarations`                            |
| **Foundation not reached**   | `building_foundation_not_reached`                                                                |
| **Sidecar — needs cleanout** | Has open `cleanout_request` (sidecar, not a diagnostic)                                          |
| **Sidecar — needs jetting**  | Has open `jetting_request` (sidecar, not a diagnostic)                                           |
| **Sidecar — access escalation** | Has qualifying `customer_access` escalation (sidecar)                                         |

Kind groups are page-level UX, not part of the query-layer model. The query layer emits raw kinds; the UI presents them grouped for triage. Adding a new diagnostic kind defaults it into the resolver-based group ("Pending review" or "Reinspection needed"); curated groups are opt-in.

## Addresses tab

### Server payload

```ts
type AddressesTabPayload = {
  addresses: AddressStatus[];          // full shape, not serialized subset
  mainlineSegments: MainlineSegmentStatus[]; // for the Map view + cross-reference
  actionsByAddress: Record<number, ActionBundle>;
  isPmPlus: boolean;
};
```

`AddressStatus.branches[]` is the canonical flat list. The tab does not receive a separate `unlinkedBranches` collection — unlinked branches sit inside `addr.branches` with `status === "unlinked"`.

### Tab header

Compact header. Always present:

- **Done count** — `addresses.filter(a => isWorkComplete(a)).length` / total in-scope. NR addresses excluded from denominator (they're out of scope, not done; see [`project-completion.md`](project-completion.md)).
- **Progress bar** — same denominator as done count.
- **Diagnostic group rollup** — one short line of equivalence-group counts (only renders groups with count > 0). Same six-group taxonomy as the row chips, so the visual language is identical from header to row. Wraps on narrow screens.
- **Sidecar rollup** — separate line for sidecar action counts (cleanouts, jettings, escalations) when non-zero.

### Filter chips

Filter chips correspond to the kind groups above, plus per-individual-kind chips on demand (for fine-grained filtering during triage). Each chip carries its address count (the same count shown in the rollup line).

### Diagnostic chip collapse — PM-action equivalence

The full address-flat kind set is granular by design (a lateral failing to reach F is a different diagnostic from a branch failing to reach a CO is a different diagnostic from a foundation not being reached) — that granularity is load-bearing on the address detail page's Issues section, where each diagnostic carries its target + resolution + resolver and PMs need to see exactly which entity needs which action.

But on the **list view row chip strip**, equal-weight chips for every kind buries the signal under noise — a single hot address can show 5–6 chips that all reduce to "stuff didn't reach where it should." For row scanability, kinds collapse into PM-action-equivalence **groups**:

| Group label                 | Kinds collapsed                                                                                                                                       | Severity color (worst-of) |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| **Conflicting**             | `lateral_conflicting_declarations`, `branch_conflicting_declarations`                                                                                 | error                     |
| **Unlinked**                | `lateral_unlinked`, `branch_unlinked_direct`, `branch_unlinked_transitive`, `branch_unlinked_rootless_chain`                                          | error                     |
| **Reach failure**           | `lateral_endpoint_not_reached`, `branch_endpoint_not_reached`, `building_foundation_not_reached`, all `*_segment_all_attempts_failed`                 | error                     |
| **Continuation issue**      | all `*_segment_unpaired_continuation`                                                                                                                 | error                     |
| **Not inspected**           | `lateral_not_inspected`, `branch_not_inspected`, all `*_segment_not_inspected`                                                                        | error                     |
| **Pending review**          | `entry_pending_review`, all `*_segment_edge_blocked_by_pending_review`                                                                                | error / warning           |

Six groups max per address row. Each chip's count = sum of all collapsed kinds. Display order matches the table (severity-priority: conflicting first, pending review last). The chip's tooltip lists the individual kinds it collapses with their counts.

**Where collapse applies:** the **tab-header rollup and the filter chips** on the Addresses tab AND the Mainline tab (same equivalence groups, scoped to mainline-segment kinds where applicable). The per-row chip strip itself now renders **synthesis-layer ActionItems** (`ActionItemChips` — see [`action-items.md`](action-items.md)), not the raw collapsed groups: the collapse is the header/filter taxonomy, ActionItems are the row-level call-to-action that already fold equivalent kinds into one suggested action.

**Where collapse does NOT apply:** the address detail page's Issues section (already shipped) renders each `Diagnostic<K>` individually with full target + resolution + resolver context. Drilling in is where granularity lives; the list view is where collapse lives.

**Adding a new diagnostic kind:** assign it to one of the six groups by PM-action equivalence (consult `pm-review-process.md`). If it doesn't fit any group, propose a seventh — but six is the soft cap. The group assignment is page-level UX, not part of the query-layer emission.

### Sort options

Server emits address-flat diagnostics in stable order; the tab adds:

- **Most issues first** (default for triage) — sort by `addr.diagnostics.length`, then alpha
- **Address A-Z** — alpha
- **Most laterals** — sort by `addr.laterals.length + addr.branches.length`
- **Recent activity** — most recently touched entry first

### Row rendering

One row per address. The row collapsed shows:

- Status dot from `addr.status`
- Address line + obligation badge (PL / NR via `TapObligationLevel.pl` / `.nr` from `src/lib/enum-metadata.ts`, never inline string codes)
- Verdict description from `addr.statusDescription`
- **Action-item chips** (`ActionItemChips`) — the synthesis layer's per-row call-to-action chips (see [`action-items.md`](action-items.md)), which already fold PM-action-equivalent diagnostics into one suggested action. (The six-group "Diagnostic chip collapse" taxonomy above drives the **tab-header rollup + filter chips**, not this row strip.)
- **Sidecar action chips** — separate strip; one chip per open cleanout / jetting / escalation. Each carries its own count + photo count where applicable.
- **Pending request hint** sub-line — when verdict is non-done AND there's an open cleanout / jetting that explains the failure (e.g. "Cleanout requested Apr 14 · CR"). Same as today.

### Row expansion

Expanded, the row reveals a per-address summary grouped exactly like the address detail page's Composition + Laterals + Branches + Actions sections, but compact (one or two screens of info, not the full drill-down):

- **Laterals** — one row per `addr.laterals[*]` with status dot, segment summary, last-touched date.
- **Branches** — one row per `addr.branches[*]`, classified by ownership (local / inbound / outbound) shown via a small badge. **Every branch in `addr.branches` renders, no exceptions.** Unlinked branches included with their kind badge (`unlinked_direct` / `unlinked_transitive` / `unlinked_rootless_chain`). The diagnostic count and the rendered list always match: a chip claiming N unlinked branches must surface N rows in the expansion.
- **Buildings** — roster line if multi-building, omitted otherwise.
- **Actions** — open cleanout / jetting / escalation requests, inline.
- **Rejected runs** — every QC-rejected entry on the address's local laterals and branches renders alongside the elected/non-elected entries, visually differentiated (struck through, dimmed, "Rejected" tag). PMs are reviewing — they need to see "we tried this 3 times, 2 failed, 1 was rejected by a previous PM." The topology query continues to drop rejected entries at the DB level (completeness math stays clean, error states reflect approved-only); a parallel query supplies rejected entries to the review surface only. Same pattern on the address detail page expansion. **This rejected-runs surface is not built yet** — the parallel display query, the struck-through rendering, and the reverse actions (Reopen → clears `qcStatus`, Accept → flips to `QcStatus.accepted`) are all deferred (see "Write-side PM actions" below). Until it lands, **Reject is one-way from the pipe tree**: a rejected run is filtered out by the topology query before election, so it drops from these rows entirely with no inline undo.
- **Open full page →** link to the address detail page for full investigation.

Accept and Reject are now wired on each elected entry row (see "Write-side PM actions" below); the remaining write-side affordances — Flag, Clear, inline Edit, the rejected-runs review surface, and manhole review — are still deferred.

## Mainline tab

### Mainline server payload

```ts
type MainlineTabPayload = {
  segments: MainlineSegmentStatus[];   // full shape
  jettingRequests: SerializedMainlineJetting[]; // sidecar
  isPmPlus: boolean;
};
```

`MainlineSegmentStatus` carries the full `Status<MainlineSegmentVerdict, MainlineSegmentDiagnosticKind>` plus `entries`, `taps`, `distance`, `pipeSystem`. No client-side derivation needed.

### Mainline tab header

Same pattern as addresses:

- **Clear count** — `segments.filter(s => s.status === "complete" && s.diagnostics.length === 0).length` / total
- **Progress bar**
- **Diagnostic group rollup** — same six-group taxonomy as the row chips (mainline kinds map to four of the groups: Reach failure / Continuation issue / Not inspected / Pending review)
- **Sidecar rollup** — open jetting requests

### Mainline filter chips

Same kind-group approach. Mainline-relevant groups:

- **All** / **No issues**
- **Reach failure** (covers `all_attempts_failed`)
- **Continuation issue** (covers `unpaired_continuation`)
- **Not inspected** (covers `not_inspected`)
- **Pending review** (covers `edge_blocked_by_pending_review`)
- **Sidecar — needs jetting**

### Mainline sort options

- **Most issues first** (default)
- **Access point** (alpha by `MH N → MH M`)
- **Distance (longest)**
- **Recent activity**

### Mainline row rendering

One row per segment:

- Status dot from `segment.status`
- Segment label (`MH 100 → MH 101`)
- Pipe system badge (Sewer / Storm)
- Distance + tap count
- **Diagnostic group chips** — same collapse pattern as addresses tab; mainline-segment kinds (`not_inspected`, `unpaired_continuation`, `all_attempts_failed`, `edge_blocked_by_pending_review`) map to the same equivalence groups (Not inspected / Continuation issue / Reach failure / Pending review respectively). Worst-of severity, count summed.
- **Sidecar action chips** — open jetting requests with photo counts

### Mainline row expansion

- **Entries** — `MainlineEntries` from `pipe-tree-view.tsx` (existing component, no change to its API). Renders elected and non-elected entries with per-entry Accept / Reject affordances (shipped); Flag / Clear / inline Edit remain deferred.
- **Jetting requests panel** — sidecar.

## Render rules

### Shared label module

All humanized labels for diagnostic kinds, severities, resolvers, and ownership live in `src/lib/addresses/diagnostic-labels.ts`. Single source of truth; both tabs and the address-detail page import from it. New kinds added to the type system require a label addition (TypeScript Record types catch missing labels at compile time).

### No hardcoded enum string codes

Obligation level checks (e.g. `obligationLevel === TapObligationLevel.pl`, `obligationLevel === TapObligationLevel.nr`) use the enum literals exported from `src/lib/enum-metadata.ts` (`TapObligationLevel.full / .pl / .nr`, `BranchTapObligationLevel.requested / .not_requested`). Same for any other closed-set enum comparison (`PipeSystem`, `Direction`, `ResultCode`, `QcStatus`, `AccessPointType`, etc.). Inline string literals for enum codes anywhere on this page are a regression.

### Severity / resolver / ownership styling

- **Severity** colors the diagnostic chip's leading dot: `error` red, `warning` amber, `info` blue. Comes from `Diagnostic.severity`.
- **Resolver** affects which filter group the diagnostic belongs to but is NOT shown on the row chip (too much noise). Surfaces in the address-detail Issues section as a small badge.
- **Ownership** (`local` / `inbound` / `outbound` / `tap-declared`) is shown on the row's branch list as a small badge so PMs can tell at a glance that an "unlinked branch" is actually inbound from another address. Not shown on diagnostic chips themselves.

## What lives on this page vs. the address detail page

- **This page** answers "across the project, what needs work and what's the most efficient triage path?" — list view, filterable, expansion is preview-only.
- **Address detail** answers "for THIS address, what's the full story?" — one screen of composition, history, photos, full diagnostic list with resolution hints.

Open the address detail page from any expanded row's "Open full page →" link.

## Write-side PM actions

The read-side overhaul shipped first; the per-diagnostic PM actions from [`pm-review-process.md`](pm-review-process.md) are wired incrementally on top of it. Status:

**Shipped** (`pipe-tree-view.tsx`, on every elected entry row — so they surface on the project tabs AND the address detail page):

- **Accept** — `AcceptButton` on elected questionable / unsuccessful runs; PM override → `QcStatus.accepted` via `PATCH /api/entries/{entryId}/accept`.
- **Reject** — `RejectButton` (two-tap confirm) on elected runs that aren't already an unaccepted failure; `qcStatus` → `rejected` via `PATCH /api/entries/{entryId}/qc`. **One-way from the pipe tree** — the query layer filters `qcStatus = rejected` before election (the load-bearing topology filter, see [`election.md`](election.md)), so a rejected run drops out of these rows; the undo path is the deferred rejected-runs surface below.

**Deferred:**

- **Rejected-runs review surface** — render every QC-rejected entry struck-through / dimmed alongside the elected + non-elected runs (a parallel display query that leaves the topology filter intact), with **Reopen** (clears `qcStatus`) / **Accept** (flips to `QcStatus.accepted`) to reverse a rejection. This is the inline undo that Reject currently lacks.
- **Flag** (`qcStatus` → `flagged`, attention marker) and **Clear** (`qcStatus` → null, restore operator default) — the `/qc` endpoint accepts both; no UI yet.
- **Inline Edit** — editing entry data on this page. Today Edit routes through the row's "View → submission editor" link rather than an inline affordance.
- **Manhole review workflow** — deferred until the manhole-review spec lands (see [`mainline-completeness.md`](mainline-completeness.md)).

Each increment is its own commit. The read-side overhaul landed first so PMs see the typed surface; write-side wiring follows once the read shape is settled.

## Out of scope

- **Map tab** — Google Maps pins, separate concern, unchanged by this overhaul.
- **Completion tab** — project-level rollup math; covered by [`project-completion.md`](project-completion.md).
- **Review tab** — video file receipt checklist only; not a diagnostic surface.
- **Mainline aggregate / `MainlineStatus`** — deferred until manhole-review workflow is built (see [`mainline-completeness.md`](mainline-completeness.md)).
