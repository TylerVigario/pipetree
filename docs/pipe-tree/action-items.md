---
implementedBy:
  - src/lib/infrastructure/action-items/
  - src/app/(dashboard)/projects/[id]/page.tsx
  - src/app/(dashboard)/projects/[id]/addresses-tab.tsx
  - src/app/(dashboard)/projects/[id]/mainline-tab.tsx
  - src/app/(dashboard)/projects/[id]/addresses/[propertyId]/page.tsx
stability: current
---

# Action Items — Synthesis Layer

The layer between the query layer (entity-scoped diagnostics) and the webapp (UI elements). Transforms `Diagnostic<K>` outputs into `ActionItem`s — the actionable units a PM operates on.

## Why this layer exists

The query layer ([`addresses-topology-completeness.md`](addresses-topology-completeness.md), [`continuation-pairing.md`](continuation-pairing.md), [`status-diagnostics.md`](status-diagnostics.md)) emits diagnostics scoped to data entities (building / lateral / branch / segment / entry). That granularity is correct for an audit log: every rule failure is recorded honestly, with its scope and target preserved.

But the PM workflow doesn't think in `lateral_endpoint_not_reached` or `building_foundation_not_reached`. The PM thinks in **work to do**: "resolve this conflict," "re-inspect this run," "accept this endpoint," "remove this building tag."

The mismatch is structural:

- A single physical event (lateral L1 didn't reach F) can produce multiple diagnostics (Rule 1 fails per-building + Rule 2 fails per-lateral). The data layer is right to emit both — they're distinct failures with distinct resolution paths in some cases. But the PM sees one problem and wonders why the count says two.
- Conversely, a single diagnostic can have multiple resolution paths the PM might pick from ("re-inspect to F" vs "accept the PL endpoint and remove the building tag"). The diagnostic's `resolution: string` field hints at one path; the PM might choose another.

**The synthesis layer collapses entity-scoped diagnostics into action-scoped items**, with explicit blocking relationships, suggested actions tied to API endpoints, and traceability back to the underlying diagnostics. The webapp renders action items, not diagnostics, on PM-facing surfaces. Diagnostics stay accessible via the audit log + entity drill-in for accountability.

## Position in the stack

```text
DB schema + writes        ←  data layer (Prisma, server-only)
   ↓
getAddressStatuses        ←  query layer — election, effective state, continuation pairing,
getMainlineSegments           rule checks, diagnostics emission. One canonical primitive
                              per entity (Status<V, K>).
   ↓
deriveActionItems         ←  synthesis layer (THIS spec). Pure transform from
                              Status<V,K> → ActionItem[]. Side-effect-free, deterministic,
                              no DB access of its own.
   ↓
project detail page,      ←  webapp layer. Consumes ActionItem[] for PM surfaces.
address detail page,         Consumes Status<V,K> for audit / entity drill-in.
mainline tab
```

The synthesis layer sits between query and webapp. It depends on the query layer's output but produces nothing the query layer needs back — strictly downstream.

## The `ActionItem` primitive

```ts
interface ActionItem {
  /** Stable identity — collisions across reads are intentional (same item on next
   *  load, same id, so the UI can preserve scroll position / filter state). */
  id: string;

  /** Typed kind. Drives label, icon, default sort priority, available actions. */
  kind: ActionItemKind;

  /** One-line title for the chip / list row. PM-facing language, not diagnostic-kind names. */
  title: string;

  /** Optional longer description for the expanded view. */
  description?: string;

  /** Severity — UI color + sort priority. */
  severity: "blocker" | "error" | "warning" | "info";

  /** Where the action applies. One item can have multiple targets when they're
   *  the same physical issue at multiple scopes (e.g. lateral + its building). */
  targets: ActionTarget[];

  /** Other action items that must resolve first. The UI grays these out (or hides
   *  them entirely) until blockers clear. Empty when this item can be acted on now. */
  blockedBy: string[];

  /** Suggested actions — buttons the PM can click. First entry is the primary
   *  recommendation; others are alternatives. UI renders the primary as a button,
   *  the rest in a "more" menu. */
  suggestedActions: SuggestedAction[];

  /** Underlying diagnostic kinds + targets that synthesized into this item.
   *  For traceability + audit. UI can expose this in a "why" tooltip. */
  derivedFrom: Array<{
    diagnosticKind: string;     // e.g. "lateral_endpoint_not_reached"
    target: DiagnosticTarget;   // same shape as Diagnostic.target
  }>;
}

interface ActionTarget {
  scope: "address" | "building" | "lateral" | "branch" | "segment" | "entry";
  /** Entity identifier — `lateralKey` for laterals, `branchKey` for branches,
   *  `entryId` for entries, etc. Same identifier scheme the diagnostics use. */
  id: string | number;
  /** Display label for the target ("L1", "Building B", "Entry from Apr 13"). */
  label: string;
}

interface SuggestedAction {
  /** PM-facing label for the button. */
  label: string;
  /** Action verb — drives icon + intent. */
  verb: "accept" | "reject" | "edit" | "reinspect" | "flag" | "reopen" | "remove-tag" | "review";
  /** Target entity for this specific action. Often (not always) one of the item's targets. */
  target: ActionTarget;
  /** API endpoint to hit, when the action is wired. Null = action is documented intent
   *  but no endpoint exists yet (Phase 2 work). */
  endpoint: string | null;
  /** Optional confirmation copy for destructive actions (Reject, Remove tag). */
  confirmation?: string;
}
```

## `ActionItemKind` enum

The synthesis layer's own typed enum. Intentionally smaller than `AddressDiagnosticKind` — collapsing diagnostic granularity into action granularity is the layer's whole job.

```ts
type ActionItemKind =
  // Data-integrity blockers — must resolve before any other action makes sense
  | "resolve_conflicting_declarations"
  | "resolve_unlinked_lateral"
  | "resolve_unlinked_branch"

  // Inspection completion — the operator has work to do
  | "lateral_needs_inspection"
  | "branch_needs_inspection"
  | "segment_needs_inspection"

  // Reach failures — collapsed across Rule 1 + Rule 2 when they describe
  // the same physical event on the same lateral or branch
  | "lateral_reach_failure"
  | "branch_reach_failure"
  | "building_unreachable"   // when a building fails Rule 1 independently of any
                             // lateral failure (multi-building, partial reach)

  // PM review — pending entries blocking edges
  | "pm_review_entry"

  // Mainline-side
  | "mainline_segment_needs_attention";
```

The enum names are PM-action-oriented, not data-condition-oriented. Compare:

| Diagnostic kind (query layer)              | ActionItem kind (synthesis layer)         |
| ------------------------------------------ | ----------------------------------------- |
| `lateral_endpoint_not_reached`             | `lateral_reach_failure`                   |
| `building_foundation_not_reached`          | (collapsed into `lateral_reach_failure` when same lateral; `building_unreachable` otherwise) |
| `lateral_segment_all_attempts_failed`      | (collapsed into `lateral_reach_failure`)  |
| `lateral_segment_unpaired_continuation`    | (collapsed into `lateral_reach_failure`)  |
| `lateral_conflicting_declarations`         | `resolve_conflicting_declarations`        |
| `lateral_unlinked`                         | `resolve_unlinked_lateral`                |
| `branch_unlinked_*` (any of three)         | `resolve_unlinked_branch`                 |
| `entry_pending_review`                     | `pm_review_entry`                         |
| `*_segment_edge_blocked_by_pending_review` | (collapsed into `pm_review_entry`)        |

## Synthesis rules

Per address, derive items in this order. Each rule reads the address's diagnostics + entity statuses and produces zero or more items.

### Step 1 — Data-integrity items (always first; severity: blocker)

These items block every other item below them on the same target chain.

**Rule S1.1 — Conflicting declarations.** For each `*_conflicting_declarations` diagnostic on the address, emit one `resolve_conflicting_declarations` item. Targets: the affected lateral or branch. Suggested actions: list the competing taps with a Reject button per tap. Other items targeting the same lateral/branch list this item's id in their `blockedBy`.

**Rule S1.2 — Unlinked lateral.** For each `lateral_unlinked` diagnostic, emit one `resolve_unlinked_lateral` item. Suggested actions: Edit the mainline entry to add a tap (primary), Accept the orphan (secondary). Items targeting reach-failures on the same lateral list this item's id in `blockedBy`.

**Rule S1.3 — Unlinked branch.** Collapse the three `branch_unlinked_*` kinds into one `resolve_unlinked_branch` item per branch. The item's title clarifies which subkind (direct / transitive / rootless) so the suggested actions can differ:

- `direct` — Edit a parent inspection to add tap, Accept orphan, Re-inspect parent
- `transitive` — Resolve parent's unlinkage (item's `blockedBy` references the parent's resolve_unlinked item)
- `rootless_chain` — Edit topmost node to add tap, Re-inspect chain root, Accept one of the chain nodes

### Step 2 — Inspection completion items (severity: error)

**Rule S2.1 — Lateral never inspected.** For each `lateral_not_inspected` diagnostic, emit `lateral_needs_inspection`. Suggested action: Re-inspect (operator queue, no PM endpoint).

**Rule S2.2 — Branch never inspected.** For each `branch_not_inspected` diagnostic, emit `branch_needs_inspection`.

**Rule S2.3 — Segment never inspected.** For each `*_segment_not_inspected` diagnostic, emit `segment_needs_inspection` (rare; usually subsumed by lateral_needs_inspection or branch_needs_inspection on the parent).

### Step 3 — Reach failure consolidation (severity: error)

This is the big one. The reason the synthesis layer exists.

**Rule S3.1 — Per-lateral reach failure.** Group these diagnostics by `lateralKey`:

- `lateral_endpoint_not_reached`
- `lateral_segment_all_attempts_failed` (any segment)
- `lateral_segment_unpaired_continuation` (any segment)
- `building_foundation_not_reached` for any building this lateral serves

Per group with at least one diagnostic, emit ONE `lateral_reach_failure` item. Title chosen by case:

- All four kinds present: "L1 didn't reach F — operator hit issues mid-run."
- Only endpoint + foundation: "L1 didn't reach F."
- Only endpoint (PL obligation, no buildings): "L1 didn't reach a terminal."
- Only foundation (lateral hit CAP, building still has no F path): "L1 reached CAP but Building B has no F path."

Suggested actions, in priority:

- Re-inspect the lateral (primary, operator queue)
- Accept the endpoint as valid (PM, if endpoint is meaningful — PL designation, sealed CAP)
- Remove building tag from L1 (PM, if building was over-tagged — only when building diagnostic is part of the group)

`derivedFrom` lists every consolidated diagnostic for traceability. UI can render "based on 3 diagnostics" with hover.

**Rule S3.2 — Per-branch reach failure.** Same structure as S3.1, scoped to a branch. Diagnostics consolidated:

- `branch_endpoint_not_reached`
- `branch_segment_all_attempts_failed`
- `branch_segment_unpaired_continuation`

Buildings don't apply to branches (branches don't directly satisfy Rule 1 — only laterals do, since a branch's destination has its own lateral roster).

**Rule S3.3 — Standalone building unreachability.** A `building_foundation_not_reached` diagnostic that didn't get consolidated into any `lateral_reach_failure` item (because none of the address's laterals had a reach failure) becomes a standalone `building_unreachable` item. This catches the multi-lateral partial-reach case: L1 reaches Building A's F, L2 doesn't reach Building B's F, Rule 2 passes for both laterals (each reached an F), but Rule 1 fails for Building B. The standalone item makes the disconnect surfacing-level explicit.

Suggested actions: Re-inspect the laterals serving this building, Remove the building tag if over-applied.

### Step 4 — PM review items (severity: warning)

**Rule S4.1 — Pending entry review.** For each `entry_pending_review` diagnostic, emit `pm_review_entry`. Suggested actions: Accept, Reject, Flag.

If a `*_segment_edge_blocked_by_pending_review` diagnostic exists for a segment whose pending entry is already covered by a `pm_review_entry` item, the segment diagnostic is consolidated into that item's `derivedFrom` (no separate item).

### Step 5 — Mainline-side items

**Rule S5.1 — Mainline segment.** For each mainline segment with diagnostics, consolidate per segment into one `mainline_segment_needs_attention` item. The synthesis pattern mirrors S3.1 but scoped to mainline kinds.

## Blocking relationships

The `blockedBy` field captures dependencies. Render rules:

- Items with non-empty `blockedBy` render after their blockers, dimmed or behind a "show blocked items" toggle.
- The PM clears blockers first; once a blocker resolves, items unblock on next read (synthesis re-runs, `blockedBy` recalculates).

Common blocking cases:

- `resolve_conflicting_declarations` on lateral L1 → blocks `lateral_reach_failure` on L1, blocks any `branch_*` items targeting branches chain-rooted at L1.
- `resolve_unlinked_lateral` on L1 → blocks `lateral_reach_failure` on L1.
- `resolve_unlinked_branch` (transitive) on B → `blockedBy` references the parent's `resolve_unlinked_branch`.

The synthesis layer computes `blockedBy` from the topology. UI just renders the relationship.

## Output shape

The synthesis layer exposes one entry point per scope:

```ts
function deriveAddressActionItems(addr: AddressStatus): ActionItem[];
function deriveMainlineSegmentActionItems(seg: MainlineSegmentStatus): ActionItem[];
```

Both pure functions. Same input → same output. No DB. No side effects. Suitable for memoization on the server.

The composer consumes them per surface:

```ts
// Per-address bundle for the project detail page row + address detail page
interface AddressActionBundle {
  address: AddressStatus;          // full status for drill-in
  items: ActionItem[];              // synthesized for PM surface
}

// Project page payload
interface ProjectActionBundle {
  addresses: AddressActionBundle[];
  mainlineSegments: Array<{
    segment: MainlineSegmentStatus;
    items: ActionItem[];
  }>;
}
```

## Consumers

**Action-items-first surfaces (consume `ActionItem[]`):**

- Project detail page Addresses tab — row chips render action items grouped by severity. Tab-header rollup counts items, not diagnostics.
- Project detail page Mainline tab — same pattern, scoped to mainline items.
- Address detail page header + Issues section — items list with action buttons inline.

**Diagnostics-first surfaces (consume `Status<V, K>`):**

- Audit / activity log — raw diagnostics, no consolidation. Accountability surface.
- Entity drill-in (per-lateral / per-branch detail pages, when they exist) — raw diagnostics for that entity, with the action items that reference it called out.
- Spec-driven testing — assertions check raw diagnostics emitted by the query layer; synthesis is tested separately.

## Traceability

Every `ActionItem` carries a `derivedFrom` array listing the diagnostics that produced it. The UI can:

- Render "based on 3 diagnostics — Lateral endpoint not reached, Foundation not reached, All attempts failed" in a tooltip.
- Link to the audit log filtered by those diagnostics.
- Show diagnostics as collapsible detail under each action item.

The reverse mapping (diagnostic → action items it contributed to) is also computable via `items.flatMap(i => i.derivedFrom).filter(d => d.diagnosticKind === X && targetMatches(d.target, t))`. Useful for the audit / drill-in surfaces.

## What this layer does NOT do

- **Does not decide what action the PM takes.** Only suggests, with priority order. The PM picks.
- **Does not make API calls.** Suggested actions carry endpoint hints; the UI dispatches.
- **Does not persist state.** Items are derived per-read; no `ActionItemRecord` table. The state lives in the underlying entries (`qcStatus`, etc.).
- **Does not modify diagnostics.** Strictly downstream.
- **Does not handle sidecar action records** (cleanout requests, jetting requests, customer-access escalations). Those are their own concern from `project-actions`. They surface alongside action items on PM surfaces but aren't `ActionItem`s themselves — they're work-tracker entries with their own lifecycle.

## Spec status of the rules

The rules above (S1.1–S5.1) are the initial set. Adding a new diagnostic kind defaults the new kind into the closest existing rule's `derivedFrom`. If a new kind doesn't fit, propose a new rule + ActionItemKind.

Synthesis is allowed to drift faster than the data layer — the data layer is the contract; the synthesis is the interpretation. Spec edits to this doc don't require migrations or schema changes.

## Out of scope (for this spec, may be picked up later)

- **Per-PM customization** (priority weights, snooze, ignore). Future feature; not in v1.
- **Cross-address rollups** (e.g. "this conflict on L1 at 100 Main affects 5 connected addresses"). Useful but additional scope.
- **Action-item history** (who acted on what when). The audit log already records the underlying entry mutations; an item-level audit view would be a separate UI concern.
- **Webapp-layer rendering rules** (chip styles, list densities, color tokens). Those live in the project-detail-page.md and address-detail-page.md specs.
