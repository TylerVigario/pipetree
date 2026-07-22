# Status & Diagnostics — Worked Examples

Case-by-case worked walkthroughs for the `Status<V, K>` primitive in [`status-diagnostics.md`](status-diagnostics.md). Each case is a precise input/output pair — readable as a test oracle. The orientation table is for fast scanning; the detailed cases give exact `Status` shapes for representative scenarios at multiple scopes.

## Orientation

| #                                                              | Scope               | Status           | Key concept                                                  |
| -------------------------------------------------------------- | ------------------- | ---------------- | ------------------------------------------------------------ |
| [1](#case-1--complete-entity-has-empty-diagnostics)            | Address / Lateral   | `complete`       | Complete entity emits no diagnostic; counts are empty        |
| [2](#case-2--severity-vs-resolver-axes-are-independent)        | Segment             | `pending_review` | `severity: "error"` ∩ `resolver: "pm"` → pending_review verdict |
| [3](#case-3--diagnostic-counts-precomputed)                    | Address             | `incomplete`     | `diagnosticCounts` mirrors `diagnostics[]` grouped by `kind` |
| [4](#case-4--scope-specific-verdict-extension-conflicted)      | Lateral             | `conflicted`     | Scope extends `VerdictCore` with `conflicted`                |
| [5](#case-5--address-flat-rollup-flattens-descendants)         | Address (rollup)    | `incomplete`     | Descendant diagnostics flatten with `target` + `ownership`   |
| [6](#case-6--cross-address-branch-dedupes-by-kind-target)      | Address (rollup)    | `incomplete` + `incomplete` | Dedupe is `(kind, target)`-keyed; same `(kind, target)` surfaces on both AddressStatus rows |
| [7](#case-7--building-diagnostic-via-foundation_not_reached)   | Address             | `incomplete`     | `BuildingDiagnosticKind` rolls up under `building_*` prefix  |

## Case 1 — Complete entity has empty diagnostics

A `complete` verdict means no `severity: "error"` diagnostics at this entity's scope. Counts mirror the empty list.

```text
Input
  AddressStatus for 3319 W Tiger Ave with one lateral L1 (M → F, success).
  Building roster: [{ name: null, hasF: true }].
  Foundation connection: yes. Full trace: yes.

Expected (per-entity surface)
  AddressStatus.status               = "complete"
  AddressStatus.statusDescription    = "Complete"   (per describeStatus("complete", {}))
  AddressStatus.diagnostics          = []
  AddressStatus.diagnosticCounts     = {}

  Inner LateralStatus L1
    .status            = "complete"
    .diagnostics       = []
    .diagnosticCounts  = {}
```

## Case 2 — Severity vs. resolver axes are independent

A diagnostic with `severity: "error"` and `resolver: "pm"` is what produces a `pending_review` verdict (per the precedence ladder). Severity says "blocking"; resolver says "PM owns the fix." Two independent axes.

```text
Input (lateral segment "M → F" on L1)
  elected entries:
    entry A: isContinuation=false, effectiveState=pending   (operator marked questionable)

Expected LateralSegmentStatus
  status                = "pending_review"   (verdict ladder: every error's resolver === "pm")
  statusDescription     = "Pending PM review"
  diagnostics: [{
    kind:        "edge_blocked_by_pending_review",
    severity:    "error",        // blocking — drives non-complete verdict
    resolver:    "pm",            // PM owns the fix
    resolution:  "PM Accepts or Rejects the pending entry — review unblocks the edge or reveals the true state.",
    target:      { scope: "lateral-segment", segmentKey: "4:M→5:F", lateralKey: "42|L1" }
  }]
  diagnosticCounts: { edge_blocked_by_pending_review: 1 }
```

If the same diagnostic had `resolver: "operator"` instead, the verdict would be `incomplete` (not `pending_review`) — the ladder requires every error's resolver to be `"pm"` to escalate to pending_review.

## Case 3 — Diagnostic counts precomputed

`diagnosticCounts` is `diagnostics[]` grouped by `kind`. The query layer precomputes it so UI filter chips and counters don't re-scan the array.

```text
Input
  AddressStatus for an address with two laterals, both unfinished:
    L1: segment "M → F" — not_inspected
    L2: segment "M → F" — all_attempts_failed
    L2: segment "M → CO 1" — not_inspected
  Plus one building that hasn't been reached: foundation_not_reached (building_main)

Expected (address-flat rollup)
  AddressStatus.status        = "incomplete"
  AddressStatus.diagnostics.length = 4
  AddressStatus.diagnosticCounts = {
    lateral_segment_not_inspected:        2,   // one on L1, one on L2
    lateral_segment_all_attempts_failed:  1,
    building_foundation_not_reached:      1
  }
```

Counts use the address-flat prefixed key set (`lateral_segment_<kind>`, `building_<kind>`, …) so UI filters can target one taxonomy.

## Case 4 — Scope-specific verdict extension (`conflicted`)

`LateralVerdict` extends `VerdictCore` with `unlinked` and `conflicted`. The lateral here has two declaring mainline taps from different submissions — the conflict is its own first-class verdict, not a `kind` under `incomplete`.

```text
Input
  LateralStatus for L1 on property 42:
    declaringTaps: [
      { fromMainlineEntryId: 101, ... },   // mainline submission #1 declared L1
      { fromMainlineEntryId: 207, ... }    // mainline submission #2 also declared L1 → conflict
    ]
    All segments complete.

Expected LateralStatus
  status              = "conflicted"
  statusDescription   = "Conflicting declarations"   (count ≤ 1 ⇒ no " — N issues" suffix)
  diagnostics: [{
    kind:       "conflicting_declarations",
    severity:   "error",
    resolver:   "pm",
    resolution: "PM rejects the incorrect mainline tap(s). Winning tap stays; others fall out.",
    target:     { scope: "lateral", lateralKey: "42|L1" }
  }]
  diagnosticCounts: { conflicting_declarations: 1 }
```

`conflicted` is its own verdict because the ladder needs to surface the integrity violation before the rest of the topology questions are even meaningful — see [`status-diagnostics.md`](status-diagnostics.md) "Verdict precedence (per-scope)."

## Case 5 — Address-flat rollup flattens descendants

`AddressStatus.diagnostics[]` carries every descendant's diagnostic with `target` pointing at the real failing entity. Per-entity surfaces (the descendant's own `diagnostics`) keep only that entity's scope.

```text
Input
  Address has lateral L1 with one failing segment "M → F" (all_attempts_failed).
  L1's branch tap declares branch B1 whose segment "B → F" hasn't been inspected.

Expected at per-entity scope
  LateralStatus L1.diagnostics = []        // L1's own scope has no issues; failures are in children
  LateralSegmentStatus "M→F"  .diagnostics = [{
    kind: "all_attempts_failed", severity: "error", resolver: "operator", ...
    target: { scope: "lateral-segment", segmentKey: "4:M→5:F", lateralKey: "42|L1" }
  }]
  BranchStatus B1.diagnostics = []
  BranchSegmentStatus "B→F".diagnostics = [{
    kind: "not_inspected", severity: "error", resolver: "operator", ...
    target: { scope: "branch-segment", segmentKey: "6:B→5:F", branchKey: "42|L1|B1" }
  }]

Expected at AddressStatus flat-rollup scope
  AddressStatus.diagnostics = [
    {
      kind: "lateral_segment_all_attempts_failed",   // prefixed
      severity: "error",
      resolver: "operator",
      ownership: "local",                             // entity lives at this address
      target: { scope: "lateral-segment", segmentKey: "4:M→5:F", lateralKey: "42|L1" }
    },
    {
      kind: "branch_segment_not_inspected",
      severity: "error",
      resolver: "operator",
      ownership: "local",
      target: { scope: "branch-segment", segmentKey: "6:B→5:F", branchKey: "42|L1|B1" }
    }
  ]
  AddressStatus.diagnosticCounts = {
    lateral_segment_all_attempts_failed: 1,
    branch_segment_not_inspected:        1
  }
```

The descendant `diagnostics[]` lists are narrower (no `ownership`, no prefix); the address-flat list is what PM-side filters and triage queues read.

## Case 6 — Cross-address branch dedupes by (kind, target)

A branch chain rooted at one address physically lands at another. The branch's failures surface on **both** AddressStatus objects — once with `ownership: "outbound"` on the rooting address, once with `ownership: "inbound"` on the destination address. They're separate AddressStatus rows, not duplicates within one.

```text
Input
  Branch B1 on lateral L1 at "3304 W Tiger" terminates at "3306 W Tiger".
  Branch segment "B → F" has not been inspected.

Expected AddressStatus for 3304 W Tiger (chain-rooted here)
  .diagnostics includes [{
    kind: "branch_segment_not_inspected",
    ownership: "outbound",                                 // entity is here but destination is elsewhere
    target: { scope: "branch-segment", segmentKey: "6:B→5:F", branchKey: "42|L1|B1" }
  }]

Expected AddressStatus for 3306 W Tiger (destination)
  .diagnostics includes [{
    kind: "branch_segment_not_inspected",
    ownership: "inbound",                                  // entity rooted elsewhere lands here
    target: { scope: "branch-segment", segmentKey: "6:B→5:F", branchKey: "42|L1|B1" }   // SAME target as above
  }]
```

Dedupe is keyed on `(kind, target)` _within a single AddressStatus_. The same `(kind, target)` pair appearing on two different AddressStatus rows is not a dedupe target — it's the lit-up-on-both-sides behavior the spec explicitly wants.

## Case 7 — Building diagnostic via `foundation_not_reached`

`BuildingDiagnosticKind` is a single-member enum (`foundation_not_reached`). The address-flat rollup surfaces it under the `building_<kind>` prefix; per-building granularity is preserved via `target.scope: "building"`.

```text
Input
  Address with two buildings: { name: null, hasF: true }, { name: "back-house", hasF: false }
  Inspected lateral L1 (M → F) reaches the main building but no inspection reaches the back-house's F.

Expected AddressStatus
  .status = "incomplete"
  .statusDescription = "Incomplete — 1 issue"   (per describeStatus("incomplete", { building_foundation_not_reached: 1 }))
  .diagnostics = [{
    kind:       "building_foundation_not_reached",
    severity:   "error",
    resolver:   "operator",
    resolution: "Edit the lateral/branch to remove the over-tagged building if invalid; otherwise operator re-inspects to reach F.",
    ownership:  "local",
    target:     { scope: "building", propertyId: 42, name: "back-house" }
  }]
  .diagnosticCounts = { building_foundation_not_reached: 1 }
```

Per-building F is non-negotiable — reaching the main building's F doesn't satisfy the back-house's F, even at the same address. See [`addresses-topology-completeness.md`](addresses-topology-completeness.md) "Foundation connection (per-building)."

---

The primitive's shape is uniform across every scope — Address, Lateral, Branch, Segment, Manhole, Mainline (chain). What changes per scope is:

- The verdict enum (`AddressVerdict`, `LateralVerdict`, `MainlineVerdict`, …).
- The kind enum (`AddressDiagnosticKind`, `BranchDiagnosticKind`, `SegmentDiagnosticKindBase`, …).
- The target tagged-union variants reachable at that scope.

Consumers reading the address-flat view see the prefixed union (`lateral_*`, `branch_segment_*`, `building_*`, …); consumers drilling into a single entity see that entity's narrower kind enum. Both reads pull from the same precomputed `Status<V, K>` — no re-walking, no re-deriving.
