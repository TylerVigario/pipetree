# Addresses — Worked Examples

Case-by-case worked walkthroughs for the address-side completeness rules in [`addresses-topology-completeness.md`](addresses-topology-completeness.md). Each case is a precise input/output pair — readable as a test oracle. The orientation table below is for fast scanning; the detailed cases that follow give exact inputs and the expected `AddressStatus` shape. Most cases use real seed addresses; cases that need to abstract away seed noise say so explicitly.

## Orientation

| #                                              | Shape                              | Buildings | Foundation     | Full trace | Verdict                        |
| ---------------------------------------------- | ---------------------------------- | --------- | -------------- | ---------- | ------------------------------ |
| [1](#case-1--happy-path-single-building)       | `M → F` single building            | 1         | ✓              | ✓          | **done**                       |
| [2](#case-2--composite-proof-via-cleanout)     | `M → CO 1 + CO 1 → F`              | 1         | ✓              | ✓          | **done** (composite)           |
| [3](#case-3--branch-cap-pattern)               | `M → CAP + F → B1` untagged        | 1         | ✓              | ✓          | **done** (branch-cap)          |
| [4](#case-4--multi-building-success)           | `M → F` + tagged branch `F → B1`   | 2         | ✓              | ✓          | **done** (multi-bldg)          |
| [5](#case-5--multi-building-failure)           | `M → F` + tagged branch `B → CAP`  | 2         | **✗**          | ✓          | **incomplete** — bldg no F     |
| [6](#case-6--cross-address-branch)             | Branch on parent L1 → destination  | paired    | paired         | paired     | **lit up both**                |
| [7](#case-7--orphaned-branch)                  | Branch inspection, no matching tap | 1         | ✓ (via own L1) | ✓ (local)  | **orphan action item**         |
| [8](#case-8--pl-terminal-obligation-dependent) | `M → PL` (obligation-dependent)    | 1         | depends        | depends    | **Full: incomplete; PL: done** |
| [9](#case-9--continuation-pairing)             | `M → F` fail + pickup continuation | 1         | ✓ (via pair)   | ✓          | **done** (continuation pair)   |

## Case 1 — Happy path single building

The simplest configuration. One lateral inspected `M → F` reaches the main house foundation directly. Real seed address: `3319 W Tiger Ave` (Day 2 inspection).

```text
Input
  laterals:
    - address: 3319 W Tiger Ave
      lateralId: L1
      building: null
      segments:
        - from: M, to: F, distance: 31.5, elected, success
      branchTaps: []
  mainlineTaps:
    - address: 3319 W Tiger Ave, lateralId: L1
  branchInspections: []

Expected AddressStatus["3319|W Tiger Ave"]
  buildings: [{ name: null, hasF: true }]
  laterals:
    - L1 (status: complete)
  branches: []
  status: "complete"
  diagnostics: []
```

## Case 2 — Composite proof via cleanout

Two runs joined at a shared cleanout (`CO 1`) together prove the `M → F` path. Neither run alone reaches the foundation; the graph-BFS reachability check stitches them into a single proof because `CO 1` appears as both the `to` of the first run and the `from` of the second. Real seed address: `3292 W Tiger Ave`.

```text
Input
  laterals:
    - address: 3292 W Tiger Ave
      lateralId: L1
      building: null
      segments:
        - from: M,    to: CO 1, distance: 18.4, elected, success
        - from: CO 1, to: F,    distance: 14.6, elected, success
      branchTaps: []
  mainlineTaps:
    - address: 3292 W Tiger Ave, lateralId: L1
  branchInspections: []

Expected AddressStatus["3292|W Tiger Ave"]
  buildings: [{ name: null, hasF: true }]    # reaches F from M via CO 1
  laterals:
    - L1 (status: complete)
  branches: []
  status: "complete"
  diagnostics: []
```

## Case 3 — Branch-cap pattern

The lateral physically dead-ends at a real `CAP`; the building connection is via a branch that tees off the lateral. Looks wrong at first glance but is correct: the lateral's terminal (CAP) is real, and the building's foundation is reached via the branch (`F → B1`).

```text
                                     ┌── F (main house via B1)
M ──── L1 ──── (B1 tap) ──── CAP     │
                  │                  │
                  └──── B1 ──────────┘
                     (F → B1)
```

Real seed address: `3266 W Tiger Ave`. **Simplified:** the real 3266 has an additional cross-address branch (B2 → 3253); this case shows only L1 + B1 to isolate the branch-cap mechanics. The full 3266 state is covered in Case 6.

```text
Input
  laterals:
    - address: 3266 W Tiger Ave
      lateralId: L1
      building: null
      segments:
        - from: M, to: CAP 1, distance: 28.7, elected, success
      branchTaps:
        - branchId: B1, building: null, location: 14.2
  mainlineTaps:
    - address: 3266 W Tiger Ave, lateralId: L1
  branchInspections:
    - address: 3266 W Tiger Ave
      lateralId: L1, branchId: B1
      building: null
      segments:
        - from: F, to: B1, distance: 16.8, elected, success

Expected AddressStatus["3266|W Tiger Ave"] (simplified)
  buildings: [{ name: null, hasF: true }]    # F reached via branch, not lateral
  laterals:
    - L1 (status: complete)
  branches:
    - B1 (declaringTap: { chainRootLateralKey: L1.key, parentPropertyId: property.id }, status: complete, F → B1)
  status: "complete"
  diagnostics: []
```

An untagged branch that reaches `CAP` instead of `F` is a valid sub-pipe case (yard drain, sealed remodel leftover). It passes both checks — the untagged branch contributes only to full-trace, doesn't add a building to the roster, and reaching CAP is enough for the full-trace obligation. Real seed address for this variant: `3291 W Luna Dr`.

## Case 4 — Multi-building success

Main house lateral reaches its foundation. Along the way the operator finds a branch tap and tags it with building `"Back Unit"` — that tag registers Back Unit as a second building at this address, which adds it to the roster. The branch is then inspected from the Back Unit's foundation, satisfying Back Unit's per-building F requirement. Real seed address: `3334 W Tiger Ave`.

```text
Input
  laterals:
    - address: 3334 W Tiger Ave
      lateralId: L1
      building: Main House
      segments:
        - from: M, to: F, distance: 34.2, elected, success
      branchTaps:
        - branchId: B1, building: Back Unit, location: 21.6
  mainlineTaps:
    - address: 3334 W Tiger Ave, lateralId: L1, building: Main House
  branchInspections:
    - address: 3334 W Tiger Ave
      lateralId: L1, branchId: B1
      building: Back Unit
      segments:
        - from: F, to: B1, distance: 17.2, elected, success

Expected AddressStatus["3334|W Tiger Ave"]
  buildings:
    - { name: "Main House", hasF: true }
    - { name: "Back Unit",  hasF: true }
  laterals:
    - L1 (status: complete, building: Main House)
  branches:
    - B1 (declaringTap: { chainRootLateralKey: L1.key, parentPropertyId: property.id, building: "Back Unit" }, status: complete)
  status: "complete"
  diagnostics: []
```

The branch's `building` tag is what drove Back Unit into the roster. An identical topology without the tag would leave the roster at `[{ name: "Main House", hasF: true }]` and treat B1 as "just pipe" — full-trace would still require B1 reached to a terminal, but no F would be demanded for a phantom second building.

## Case 5 — Multi-building failure

Same configuration shape as Case 4, but the branch dead-ends at a `CAP` before reaching the building. The tag registered a building in the roster; the branch inspection doesn't provide an F for it. Real seed address: `21347 Haslam Ave`.

```text
Input
  laterals:
    - address: 21347 Haslam Ave
      lateralId: L1
      building: null
      segments:
        - from: M, to: F, distance: 33.7, elected, success
      branchTaps:
        - branchId: B1, building: Granny Flat, location: 18.4
  mainlineTaps:
    - address: 21347 Haslam Ave, lateralId: L1
  branchInspections:
    - address: 21347 Haslam Ave
      lateralId: L1, branchId: B1
      building: Granny Flat
      segments:
        - from: B1, to: CAP 1, distance: 6.2, elected, success

Expected AddressStatus["21347|Haslam Ave"]
  buildings:
    - { name: null,          hasF: true }     # main house reached via L1
    - { name: "Granny Flat", hasF: false }    # branch reached CAP, not F
  laterals:
    - L1 (status: complete)
  branches:
    - B1 (chain-root: L1, building: Granny Flat, branch.status: complete, B1 → CAP 1)
  status: "incomplete"
  diagnostics:
    - { kind: "building_foundation_not_reached", target: { scope: "building", name: "Granny Flat" }, ownership: "local" }
  diagnosticCounts: { building_foundation_not_reached: 1 }
```

The **"foundation fails, full-trace passes"** shape. Either the operator was wrong about the branch serving the Granny Flat (over-tag — PM removes the tag, foundation check re-triggers and the address becomes done), or the Granny Flat is genuinely unverified (PM escalates to a field visit). Same data, two possible resolutions; the PM decides from the video and site context.

## Case 6 — Cross-address branch

A branch tap hosted on one property's lateral points to a different property. Both addresses end up in scope (rule 3). The destination address owns the BranchStatus in `addr.branches[]` (with `declaringTaps[0].parentPropertyId !== property.id` marking it as inbound cross-address). The parent address finds the same BranchStatus via its lateral's `subBranchTaps[]` — same object, full-trace obligation on both sides.

**Simplified hypothetical.** The seed's real 3266 → 3253 has additional state on both sides (3266 also has a same-address B1; 3253 also has its own local L1 with a found-but-untraced tap). This case shows a pure cross-address scenario where the destination has no other evidence, isolating rule 3's "lit up by inbound" route.

```text
Input
  laterals:
    - address: 100 Example Ln        # parent
      lateralId: L1
      building: null
      segments:
        - from: M, to: CAP 1, distance: 28.7, elected, success
      branchTaps:
        - branchId: B1
          destinationAddress: 200 Example Ln   # cross-address destination
          building: null
          location: 21.6
  mainlineTaps:
    - address: 100 Example Ln, lateralId: L1
  branchInspections:
    - address: 200 Example Ln        # destination, not parent
      lateralId: L1, branchId: B1
      building: null
      segments:
        - from: F, to: B1, distance: 24.6, elected, success

Expected AddressStatus["100|Example Ln"] (parent)
  buildings: [{ name: null, hasF: false }]  # parent's roster has no F — L1 is M → CAP; branch at 200 serves 200's building, not 100's
  laterals:
    - L1 (status: complete, M → CAP)
  branches: []                               # outbound branch lives at 200, not 100
  status: "incomplete"
  diagnostics:
    - { kind: "building_foundation_not_reached", target: { scope: "building", name: null }, ownership: "local" }
  diagnosticCounts: { building_foundation_not_reached: 1 }

Expected AddressStatus["200|Example Ln"] (destination)
  buildings: [{ name: null, hasF: true }]   # F reached via inbound cross-address branch
  laterals: []                               # no local lateral at the destination in this simplified case
  branches:
    - B1 (declaringTap: { chainRootLateralKey: L1@100.key, parentPropertyId: 100 }, status: complete, F → B1)
  status: "complete"
  diagnostics: []
```

The destination's address enters the list purely because of the inbound branch — no mainline tap, no local lateral inspection needed. That's the "lit up by inbound" scoping route from rule 3. The destination's building roster entries come from the inbound tap's `building` field (null here, contributing the default). If the parent were to gain its own F independently (say, from a future same-address branch), the parent's foundation check would flip to passing without affecting the destination.

## Case 7 — Orphaned branch

A branch inspection exists in the DB but no lateral anywhere in the project has a branch tap declaring it. The reverse lookup over `Tap.branchId` comes up empty. Real seed address: `3317 W Luna Dr`.

```text
Input
  laterals:
    - address: 3317 W Luna Dr
      lateralId: L1
      building: null
      segments:
        - from: M, to: F, distance: 33.1, elected, success
      branchTaps: []                 # no tap for any B*
  mainlineTaps:
    - address: 3317 W Luna Dr, lateralId: L1
  branchInspections:
    - address: 3317 W Luna Dr        # same address, but no parent tap declares this branch
      lateralId: L1, branchId: B1
      building: null
      segments:
        - from: F, to: B1, distance: 19.4, elected, success

Expected AddressStatus["3317|W Luna Dr"]
  buildings: [{ name: null, hasF: true }]    # L1 M → F is unaffected by the orphan
  laterals:
    - L1 (status: complete)
  branches:
    - B1 (declaringTaps: [], status: "unlinked")   # direct unlinkage — no tap declares B1
  status: "unlinked"                          # precedence: any `_unlinked` diagnostic present
  diagnostics:
    - { kind: "branch_unlinked_direct", target: { scope: "branch", branchKey: "<3317's id>|L1|B1" }, ownership: "local" }
  diagnosticCounts: { branch_unlinked_direct: 1 }
```

The unlinked branch does not feed the foundation-connection or full-trace checks — it's a pending PM decision, not accepted infrastructure. Resolution paths: (a) retroactively add the missing tap to the original L1 inspection, (b) re-inspect L1 to capture the tap properly, or (c) PM override to accept the orphan (sealed sub-line from a prior plumbing reroute, etc.). Once resolved, the branch loses the `branch_unlinked_direct` diagnostic and its status re-derives to `complete` under the normal rules.

## Case 8 — PL terminal (obligation-dependent)

The lateral ends at a property line marker (`PL`). Outcome depends on the tap's obligation level — see [Obligation levels](addresses-topology-completeness.md#obligation-levels). Real seed address: `3280 W Tiger Ave`.

```text
Input
  laterals:
    - address: 3280 W Tiger Ave
      lateralId: L1
      building: null
      segments:
        - from: M, to: PL 1, distance: 31.2, elected, success
      branchTaps: []
  mainlineTaps:
    - address: 3280 W Tiger Ave, lateralId: L1
  branchInspections: []

At Full obligation (default):
  Expected AddressStatus["3280|W Tiger Ave"]
    buildings: [{ name: null, hasF: false }]   # no F reached
    laterals:
      - L1 (status: incomplete)
    branches: []
    status: "incomplete"
    diagnostics:
      - { kind: "lateral_endpoint_not_reached", target: { scope: "lateral", lateralKey: "<3280's id>|L1" }, ownership: "local" }
      - { kind: "building_foundation_not_reached", target: { scope: "building", name: null }, ownership: "local" }
    diagnosticCounts: { lateral_endpoint_not_reached: 1, building_foundation_not_reached: 1 }

At PL obligation:
  Expected AddressStatus["3280|W Tiger Ave"]
    buildings: [{ name: null, hasF: false }]   # F never reached — PL is the terminal
    laterals:
      - L1 (status: complete)                  # PL counts as a terminal at PL obligation
    branches: []
    status: "complete"                         # Rule 1 waived (no building_foundation_not_reached emitted); Rule 2 satisfied via PL
    diagnostics: []
```

At Full obligation, PL is not a terminal — the lateral is incomplete and both checks fail. At PL obligation, PL replaces the foundation requirement and becomes a valid terminal. The foundation check is waived (not satisfied by PL — waived entirely), and the lateral reaching PL satisfies both the property-line obligation and full-trace.

## Case 9 — Continuation pairing

The original inspection fails partway through — operator couldn't push the camera all the way to F (collapse, obstruction, or the segment is too long for one pass). The operator then inspects as a continuation. Neither run alone covers the whole pipe; together they do. Per [`continuation-pairing.md`](continuation-pairing.md), the pair closes only when the original attempt is effective-unsuccessful or pending.

Simplified hypothetical — the seed doesn't currently include a clean continuation case.

```text
Input
  laterals:
    - address: 300 Example Ln
      lateralId: L1
      building: null
      segments:
        - from: M, to: F, distance: 12.0, elected, unsuccessful, isContinuation: false
        - from: F, to: M, distance: 35.0, elected, success,      isContinuation: true
      branchTaps: []
  mainlineTaps:
    - address: 300 Example Ln, lateralId: L1
  branchInspections: []

Expected AddressStatus["300|Example Ln"]
  buildings: [{ name: null, hasF: true }]   # pair closes the M↔F edge
  laterals:
    - L1 (status: complete)
  branches: []
  status: "complete"
  diagnostics: []
```

Continuation-pairing evaluation for the `M ↔ F` segment:

- Original-attempt elected state: **unsuccessful** (operator couldn't push through)
- Continuation elected state: **accepted** (operator completed from the F side)
- Edge exists via the pair → M → F edge added to the graph → rule 1 (foundation) and rule 2 (full trace) both pass.

Variants:

- **If the original were also success** (redundant coverage): the original carries the edge standalone; the continuation is redundant but harmless.
- **If the original never existed** (unpaired continuation): no pair partner → no edge → segment incomplete. The continuation becomes an unpaired claim requiring an original attempt to close.
- **If a PM later QC-rejects the failed original** (e.g. the video is poor quality): the original drops out of the pool → continuation becomes unpaired → segment re-opens as incomplete. Cleanup has the intended downstream effect of requiring a better inspection.
- **Same-end pickup variant:** if the continuation is logged with `from: M, to: F` instead of the reversed direction (operator drove the crawler to the stoppage point and zeroed footage), the pair still closes — partner lookup treats same-direction and reverse-direction originals equivalently.

## Case 10 — NotRequested branch (obligation waiver)

The operator finds a branch during lateral inspection but flags the tap as `NotRequested` — sealed sub-line, yard drain, neighbor's pipe, or explicit out-of-scope. The branch inspection is skipped; the tap records the discovery.

```text
Input
  laterals:
    - address: 400 Example Ln
      lateralId: L1
      building: null
      segments:
        - from: M, to: F, distance: 30.0, elected, success
      branchTaps:
        - branchId: B1, building: null, location: 12.0, obligationLevel: not_requested
  mainlineTaps:
    - address: 400 Example Ln, lateralId: L1
  branchInspections: []                                                        # B1 never inspected

Expected AddressStatus["400|Example Ln"]
  buildings: [{ name: null, hasF: true }]         # NotRequested branch doesn't contribute a building
  laterals:
    - L1 (status: complete)
  branches:
    - B1 (declaringTaps[0].obligationLevel: not_requested, status: "not_started", obligationLevel: not_requested)
  status: "complete"                              # NotRequested branch exempt from Rule 2
  diagnostics: []                                 # no branch_not_inspected emitted for NR-obligation branches
```

Flipping the tap's obligation to `Requested` (1) would re-enter Rule 2 — the address would then surface `branch_not_inspected` and land at `incomplete` until the crew traces B1.

## Case 11 — Conflicting declarations (branch)

Two elected non-QC-rejected taps declare the same `(destinationPropertyId, lateralId, branchId)` triple. Operator recorded the branch from two different parent inspections, or a data-entry mistake duplicated the declaration.

```text
Input
  laterals:
    - address: 500 Example Ln
      lateralId: L1
      segments:
        - from: M, to: F, distance: 28.0, elected, success
      branchTaps:
        - branchId: B1, location: 11.0           # tap A
  branchInspections:
    - address: 500 Example Ln
      lateralId: L1, branchId: B1
      segments:
        - from: B1, to: F, distance: 14.0, elected, success
      subBranchTaps:
        - branchId: B1, location: 6.0             # tap B — also declares (500, L1, B1)
                                                   # (would normally declare a sub-branch; here it matches
                                                   #  L1's own B1 triple, creating the conflict)

Expected AddressStatus["500|Example Ln"]
  laterals:
    - L1 (status: complete)
  branches:
    - B1 (declaringTaps: [tap A, tap B], status: "conflicted")
  status: "conflicted"                            # conflicted wins over every other verdict at address level
  diagnostics:
    - { kind: "branch_conflicting_declarations", target: { scope: "branch", branchKey: "500|L1|B1" }, ownership: "local" }
  diagnosticCounts: { branch_conflicting_declarations: 1 }
```

Resolution: PM rejects one of the two taps via the normal Reject flow. Winning tap's inspection stays, rejected tap's inspection becomes unlinked (and gets its own resolution path if it was an independent inspection, or moot if it was a duplicate).

## Case 12 — All-segments pending-review

Every elected segment on a lateral is a questionable entry waiting for PM. Tests the blockers-based derivation of the lateral verdict.

```text
Input
  laterals:
    - address: 600 Example Ln
      lateralId: L1
      segments:
        - from: M,    to: CO 1, distance: 18.0, elected, questionable  # pending review
        - from: CO 1, to: F,    distance: 14.0, elected, questionable  # pending review
      branchTaps: []
  mainlineTaps:
    - address: 600 Example Ln, lateralId: L1
  branchInspections: []

Expected AddressStatus["600|Example Ln"]
  laterals:
    - L1 (status: "pending_review")                  # blockers set: 2 segment edge_blocked diagnostics, all resolver=pm
      segments:
        - M → CO 1 (status: "pending_review")
        - CO 1 → F (status: "pending_review")
  branches: []
  status: "pending_review"                           # address flat view: every error is pm-resolvable
  diagnostics:
    - { kind: "lateral_segment_edge_blocked_by_pending_review", target: { scope: "lateral-segment", segmentKey: "M→CO 1", lateralKey: "600|L1" }, ownership: "local" }
    - { kind: "lateral_segment_edge_blocked_by_pending_review", target: { scope: "lateral-segment", segmentKey: "CO 1→F", lateralKey: "600|L1" }, ownership: "local" }
  diagnosticCounts: { lateral_segment_edge_blocked_by_pending_review: 2 }
```

PM Accept on both entries flips to `complete` at every scope. PM Reject sends crew back — verdict becomes `incomplete` (re-inspection required).

## Case 13 — NR address with conflicting declarations

The mainline tap at 700 Example Ln is obligation NR (out of scope), but a downstream data issue fires: two mainline taps conflictingly declare the same `(propertyId, lateralId)` pair. NR waives rules 1-3, but conflicting-declarations fires regardless of obligation.

```text
Input
  mainlineTaps:
    - address: 700 Example Ln, lateralId: L1, obligationLevel: nr    # NR — tap A
    - address: 700 Example Ln, lateralId: L1, obligationLevel: nr    # NR — tap B (duplicate declaration)
  laterals: []
  branchInspections: []

Expected AddressStatus["700|Example Ln"]
  obligationLevel: nr                              # NR
  laterals: []
  branches: []
  status: "conflicted"                             # data-integrity diagnostic fires even at NR obligation
  diagnostics:
    - { kind: "lateral_conflicting_declarations", target: { scope: "tap-declared-lateral", propertyId: 700-id, lateralId: "L1" }, ownership: "tap-declared" }
  diagnosticCounts: { lateral_conflicting_declarations: 1 }
```

`isWorkComplete` = false (fails the `obligationLevel !== TapObligationLevel.nr` half). The address contributes nothing to work-completion ratios. But `status: "conflicted"` still surfaces to PM — the duplicate declaration is a real data issue that shouldn't be silenced by the scope waiver. Resolution: PM rejects the duplicate tap, verdict re-derives to `complete` on next read (still NR, still work-invisible, but now data-clean).
