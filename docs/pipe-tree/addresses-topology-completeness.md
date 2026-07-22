---
implementedBy:
  - src/lib/infrastructure/pipe-tree/addresses.ts
  - src/lib/infrastructure/pipe-tree/helpers.ts
  - src/app/(dashboard)/projects/[id]/page.tsx
  - src/app/(dashboard)/projects/[id]/pipe-tree-view.tsx
stability: current
---

# Addresses — Topology & Completeness

How the system decides whether an address is **done**. Covers the address-scoped completeness checks (foundation connection + full trace) and the rules that bring an address into scope. Mainline-side completeness lives in [`mainline-completeness.md`](mainline-completeness.md). PM actions that change the underlying entry state live in [`pm-review-process.md`](pm-review-process.md).

Worked examples (case-by-case input/output walkthroughs that read as test oracles) live in [`addresses-topology-examples.md`](addresses-topology-examples.md).

## Primitives this spec builds on

Three segment-level primitives feed every rule below. Each has its own spec; this doc references them rather than redefining them.

- **Election** — which entry is the canonical run for a segment. See [`election.md`](election.md). Newest `createdAt` in scope wins; query-time derivation.
- **Effective state** — operator result code + PM QC override collapsed to `accepted` / `rejected` / `pending`. See [`pm-review-process.md`](pm-review-process.md) for the truth table.
- **Continuation pairing** — when a segment provides an edge in the reachability graph. See [`continuation-pairing.md`](continuation-pairing.md). Original attempts and continuations elect independently; a continuation never contributes an edge on its own.

The **topology filter** below applies these in order: only entries whose elected form has effective state `accepted` AND whose segment passes the continuation pairing rule contribute to the completeness checks. QC-rejected entries don't contribute to either primitive — the query layer is explicit about effective state end-to-end via the `effectiveState()` derivation, so rejected entries either never enter the candidate set or get filtered before election. The exact mechanism (DB-level `where` filter on the entry query, downstream map-omission cascade for tap rows referencing rejected parents, etc.) is an implementation concern, not a spec requirement.

## Overview

Three rules, evaluated per address (assuming **Full obligation** — the default; PL and NR modify the terminal/foundation sets, see [Obligation levels](#obligation-levels)):

1. **Foundation connection** — every building has a proven path to the public main via F.
2. **Full trace** — every lateral and branch reaches a real terminal.
3. **Address scope** — what brings an address into the list in the first place.

## Rules

### 1. Foundation connection per building

For every building at an address that uses the sewer, there must be an unbroken path from the building's `F` to the public mainline `M`, evidenced by elected segments with effective state `accepted`. **`F` is the only access point type that satisfies this check** — not `CAP`, not `CO`, not a wall-adjacent cleanout. No exceptions.

Every structure with plumbing needs a pipe to carry waste, and in this system that pipe begins at the foundation. One F per building in the roster — not one F per lateral. If L1 and L2 both serve the same building (the implicit unnamed default), a single F reached by either lateral satisfies the building's foundation check. Multiple laterals serving the same building are redundant paths to the same structure; proving the connection once is sufficient.

**Building roster — where buildings come from.** The roster at an address is built from:

- Every local lateral's `building` field (`addr.laterals[].building`). A `null` building is the implicit default structure at a single-structure address. **Empty strings are normalized to null** — a lateral with `building: ""` and a declaring-tap with `building: null` are the same implicit default, not two different buildings.
- Every **Requested** branch at this address (`addr.branches[]`, filtered by `declaringTap.obligationLevel === BranchTapObligationLevel.requested`), evaluated per declaring tap. NotRequested taps don't contribute building entries — the operator asserting "not my job" also asserts "don't count this structure as owed an F." For each remaining `branch.declaringTaps[i]`:
  - **Same-address branch** (`declaringTap.parentPropertyId === property.id`): contributes only when `declaringTap.building` differs from the parent inspection's building (`declaringTap.parentBuilding`). That's the **"register another building"** signal — the operator is asserting a distinct structure exists here. A tap tagged with the same building as its parent contributes nothing new. ("Parent inspection" is whatever `parentInspectionId` resolves to — a lateral for a direct branch, another branch for a sub-branch.)
  - **Inbound cross-address branch** (`declaringTap.parentPropertyId !== property.id`): `declaringTap.building` always contributes. The parent lives at a different address, so there's no parent-building to inherit from; the branch's building tag IS the building at this address.

Buildings exist in the roster **only because they use the sewer.** A shed, detached garage with no plumbing, or unhooked guest house is not in the roster. An operator mistakenly tagging such a structure is the over-tagged-branch failure mode; PM review removes the tag.

**Composite proof.** Multiple runs joining at a shared conclusive intermediate (`CO`, `B`, `MH`) stitch into a single end-to-end proof. `M → CO 1` paired with `CO 1 → F` proves foundation reach just as well as a single `M → F` run. The reachability check is a **graph BFS** over elected accepted segments (`reachesAnyTarget` in `helpers.ts`) — it composes naturally.

### 2. Full trace to a real terminal

Every pipe the address owns must be traced to a **real terminal** on an elected segment with effective state `accepted`. Real terminals:

- **`F`** (building foundation) — always conclusive.
- **`CAP`** (physical sealed end-of-pipe) — always conclusive.

**`CO` is never a terminal on its own.** A run ending at a cleanout is incomplete unless a follow-up run pushes past it as part of a composite proof. A meaningfully-designated CO (e.g. `CO RVDUMP`) validated via video by a PM could serve as a terminal, but the PM-validation workflow is not built — these render as plain incomplete today.

**`EWZ` is always inferential** — the operator hit the project edge without visually verifying a terminal. Needs PM review; renders as plain incomplete today.

A discovered-but-untraced branch (tap exists on a lateral or branch inspection, no branch inspection matches) fails this check — the branch is an unknown pipe and boring activity depends on the network being fully traced. This is the "found a branch, didn't trace it" case, regardless of whether the discovering inspection was a lateral (direct branch) or a branch (sub-branch).

**What "owns" means for full-trace.** An address owns four categories of child obligations. Each is independent; all must pass:

1. **Every local lateral** (`addr.laterals[]`) must be `complete`. Includes laterals reached from inspections and laterals declared by a mainline tap but never inspected (the "Not inspected" case below).
2. **Every tap-declared lateralId** at this address must have a topology-contributing inspection. A mainline tap that says "L1 and L2 exist at 2140 Floral" creates two independent obligations; L1 complete + L2 missing fails the check. (Redundant with #1 for inspected cases; the gap is the "never inspected" case — caught here.)
3. **Every Requested branch at this address** (`addr.branches[]` — same-address and inbound cross-address both land here) must be `complete`. Distinguished inside each `BranchStatus` by whether `declaringTaps.some(t => t.parentPropertyId === addr.property.id)`. NotRequested branches (`declaringTaps[0].obligationLevel === BranchTapObligationLevel.not_requested`) are excluded from this check — see "Branch tap obligation" below.
4. **Every Requested outbound branch** chain-rooted at one of this address's laterals (destination elsewhere) must be `complete`. Walk each `lateral.subBranchTaps[]` and each sub-branch's own `subBranchTaps[]` recursively to enumerate; resolve each tap's declared branch via `(parentInspectionId, lateralId, branchId)` key, and skip taps where `obligationLevel === BranchTapObligationLevel.not_requested`. The parent inspection declared the branch, so its completion is this address's obligation regardless of where the branch ends up. Catches "L1 here tee'd a branch into 102 Example Ln and the operator never pushed a camera through it" — 100 isn't fully traced until that branch is traced (unless the operator marked the tap NotRequested).

Outbound and inbound are symmetric: the branch's completeness shows up in *two* addresses' full-trace rollups (parent's and destination's), reflecting that both PMs have a stake in finishing the trace. The BranchStatus object is the same identity on both sides; the rollup just finds it from two different entry points (subBranchTaps at the parent, direct `addr.branches[]` at the destination).

**Rule 1 vs Rule 2 — complementary, not redundant.** Rule 1's terminal set ({F}) is a strict subset of Rule 2's ({F, CAP} at Full, {F, CAP, PL} at PL). They answer different audience questions:

- Rule 1: "Is this building actually connected to the public main?" — F-only, because only F demonstrates the building is plumbed through.
- Rule 2: "Did the operator finish the run?" — F or CAP both qualify (CAP = sealed end-of-pipe found, no further inspection possible). Rule 2 also covers entities Rule 1 doesn't (branches, outbound branches, tap-declared-but-uninspected laterals).

Both diagnostics fire when both fail. This is correct at the data layer — they describe distinct failures with distinct resolution paths. The UI-side concern of surfacing the same underlying event as two separate chip entries is resolved by the synthesis layer (see [`action-items.md`](action-items.md)), which consolidates diagnostics into PM-action items before render. The query layer does not suppress; it emits honestly.

### 3. Address scope

An address is in scope for the checks if **any** of the following is true:

- A mainline tap declares it. The primary route — operator inspects the main and drops Tap rows for each lateral connection.
- A lateral or branch inspection lives at it. Direct-inspection route.
- A cross-address branch tap points to it from another property's lateral. The "lit up by inbound branch" route.

Each address appears once in the list regardless of how it was discovered. Rules 1–3 run against whatever inspections and branch references resolve at the address.

### Parent-declaration primitive

Shared mechanism for the next two rules (Unlinked and Conflicting declarations). A child inspection's attachment to the topology is determined by reverse-lookup over elected non-QC-rejected `Tap` rows that match the child's identity:

- **Lateral child** — match key `(propertyId, lateralId)`; parents are mainline-tap rows.
- **Branch child** — match key `(destinationPropertyId, lateralId, branchId)`; parents are tap rows on any lateral or branch inspection.

The count determines the outcome:

| Matches | Outcome                  | Error state              |
| ------- | ------------------------ | ------------------------ |
| 0       | no parent declares child | **Unlinked**             |
| 1       | correctly attached       | (no error)               |
| N > 1   | too many parents         | **Conflicting declarations** |

Rejected parents don't declare anything — the count operates on declaring taps whose parent inspections have effective state ≠ rejected. The exact code-level filter (whether the count pre-filters or whether rejected-parent taps fall out via map-omission upstream) is an implementation concern; the invariant is that rejected parents don't contribute to the N. Topology hierarchy is `Mainline ← Lateral ← Branch`; each child looks one level up, never further. Asking a branch for a mainline tap is a category error — branches never touch mainlines directly, so a branch's reverse-lookup never walks the mainline layer.

### Unlinked — child with no declaring parent (0 matches)

- **Unlinked lateral** — `LateralStatus.status === "unlinked"`. Lateral inspection exists at `(propertyId, lateralId)`, no mainline-tap row declares that pair. Resolution: retroactive tap correction on the mainline entry, mainline redo, or PM override (accept the orphan if the lateral taps off an out-of-scope main).
- **Unlinked branch** — lives in `AddressStatus.branches[]` at the branch's destination with `status: "unlinked"`. Branch inspection exists at `(destinationPropertyId, lateralId, branchId)`, but its **chain doesn't terminate at a lateral**. Three distinct kinds (emitted as separate `Diagnostic.kind` values so PMs see which case they're resolving):
  - **`branch_unlinked_direct`** — 0 matches from the primitive above. No tap anywhere declares the triple. `declaringTaps: []`. Resolution: add a tap to a parent (lateral or branch) declaring this branch's triple, or PM override.
  - **`branch_unlinked_transitive`** — 1 match from the primitive, but the immediate parent inspection (the one `declaringTaps[0].parentInspectionId` points at) is itself unlinked. Resolution: resolve the parent's unlinkage and this branch's status re-derives on next read.
  - **`branch_unlinked_rootless_chain`** — chain walks up through multiple declaring taps but never reaches a lateral (`declaringTaps[0].chainRootLateralKey === null`). The chain's topmost node is unlinked. Resolution: retroactive tap on the topmost unlinked node, re-inspect the chain's root, or PM override on one of the chain nodes.

### Conflicting declarations — child with multiple declaring parents (N matches)

Error state, not "ambiguity." No silent disambiguation — election would hide the conflict; the right move is to force a human to resolve it.

- **Conflicting lateral declarations** — N mainline taps declare the same `(propertyId, lateralId)` pair. Possible causes: duplicate Tap row from operator mis-entry, two mainline inspections at different locations both claiming the lateral, or a genuinely ambiguous connection needing human review. Resolution: PM rejects the incorrect tap(s) via the normal Reject flow. Winning tap stays; rejected taps fall out of the declaring set — if zero remain, the lateral becomes Unlinked and gets its own resolution path.
- **Conflicting branch declarations** — N parent taps declare the same `(destinationPropertyId, lateralId, branchId)` triple. A physical branch exists in exactly one place with one ID; multiple parents claiming it means at least one is wrong. Scope for the uniqueness check is the connected sub-tree: a branch declared at 3253's B1 must not appear as a separate declaration anywhere else in the chain rooted at the same mainline, whether on a local lateral, on another address's lateral via cross-address tap, or on a branch inspection via sub-branch tap. Resolution: PM rejects the incorrect tap(s). Winning tap's inspection stays; rejected tap's inspection becomes unlinked (and gets its own resolution path).

## Obligation levels

### Propagation

Obligation is **authoritative on the tap** and **denormalized onto every entity it governs** so derivation logic doesn't walk back through parents:

| Layer                                   | `obligationLevel` source                                                      |
| --------------------------------------- | ------------------------------------------------------------------------------- |
| `MainlineTapRef` / `BranchTapRef`       | Written by operator / PM. The canonical value.                                  |
| `AddressStatus.obligationLevel`       | Strictest across all `MainlineTapRef`s declaring laterals at this address.      |
| `LateralStatus.obligationLevel`       | Strictest across this lateral's own `declaringTaps[].obligationLevel`.        |
| `LateralSegmentStatus.obligationLevel` | Inherited from parent `LateralStatus`.                                         |
| `BranchStatus.obligationLevel`        | Strictest across this branch's own `declaringTaps[].obligationLevel`.         |
| `BranchSegmentStatus.obligationLevel` | Inherited from parent `BranchStatus`.                                           |

"Strictest" is per-enum:

- Mainline tap obligation (`TapObligationLevel`): strictest wins — `full > pl > nr`.
- Branch tap obligation (`BranchTapObligationLevel`): `requested` wins over `not_requested`.

Denormalization means every Status object carries the effective obligation for its own evaluation. Readers don't walk the tree to find it; the query layer populates it during composition.

**`BranchStatus.obligationLevel` is Requested/NotRequested only — a separate axis from Full/PL/NR.** A branch's Full/PL/NR obligation (which governs its terminal set) comes from the destination address's `AddressStatus.obligationLevel`, not from any per-branch field. See [PL → branch terminal set](#branch-terminal-set-governed-by-destination-address).

### Mainline tap obligation (Full / PL / NR)

Each mainline tap carries an obligation level. When multiple mainline taps exist at the same address with different levels, **the strictest wins: Full > PL > NR**.

| Level              | Rule 1 (foundation)              | Rule 2 (full trace)   | Rule 3 (scope)                |
| ------------------ | -------------------------------- | --------------------- | ----------------------------- |
| **Full** (default) | Applied — every building needs F | Terminals: F, CAP     | In scope                      |
| **PL**             | Waived                           | Terminals: F, CAP, PL | In scope                      |
| **NR**             | N/A                              | N/A                   | **Excluded from denominator** |

### PL (property line)

The work stops at the public/private boundary. Foundation isn't part of the contract at PL — there's no expectation to reach it.

- Rule 1 is **waived entirely** — no `building_foundation_not_reached` diagnostics are emitted for PL addresses, regardless of inspections, terminal-reach, or anything else. Foundation isn't being asserted as reached; it's not being evaluated. PL is a different contract.
- Rule 2 terminal set becomes `{F, CAP, PL}` for both laterals and branches. CAP is sufficient on its own — a lateral can end at CAP without ever touching PL and still be complete. F counts too if a building happened to be reached, but it's not required.

#### Branch terminal set: governed by destination address

A branch lives at its destination address (`branch.property.id`). The destination's mainline obligation is what governs its terminal set — same principle as laterals (each entity's terminal set comes from its own scope's obligation), applied to the entity's *physical* location. The chain-root lateral's obligation does not enter the branch terminal decision.

Concrete cases:

| Chain-root lateral | Destination address | Branch terminal set |
| ------------------ | ------------------- | ------------------- |
| Full @ A           | Full @ A            | `{F, CAP}`          |
| PL @ A             | PL @ A              | `{F, CAP, PL}`      |
| Full @ A           | PL @ B (cross)      | `{F, CAP, PL}`      |
| PL @ A             | Full @ B (cross)    | `{F, CAP}`          |

Rationale: the work contract for the pipe terminating at B is B's contract, regardless of which property's lateral discovered the branch. A PL-obligation destination contracts the work to stop at the property line — branches there can terminate at PL just like laterals do. Conversely, a Full-obligation destination demands F or CAP termination even for branches that arrived from a PL chain-root.

NR destinations excuse the branch from terminal-reach checks entirely (Rule 2 doesn't apply at NR), same as for laterals.

### NR (not requested)

NR is a **scope modifier, not a verdict**. The operator is declaring the address isn't theirs to inspect — typically opposite-side-of-street taps during directional boring. The tap is recorded as ground truth but the address has no inspection obligation.

**Two orthogonal concerns.** `AddressStatus.status` (verdict) answers a **data-integrity** question: "is the data at this address internally consistent?" `AddressStatus.obligationLevel` (scope) answers a **work-contract** question: "is this address part of the work contract?" They're independent. A consumer asking "is this address done in the work sense" needs BOTH — scope-in AND verdict-clean:

```ts
const isWorkComplete = (addr: AddressStatus): boolean =>
  addr.obligationLevel !== TapObligationLevel.nr && addr.status === "complete";
```

- Rules 1–3 emit no diagnostics at NR obligation — the rules don't apply, so no "failure" to report. An NR address with no data-integrity issues derives to `status: "complete"` — which means "no data issues," not "work done." An NR address is **never work-complete** because it was never work-in-scope.
- Data-integrity diagnostics (`*_unlinked*`, `*_conflicting_declarations`) fire regardless of obligation. An NR address with such a diagnostic lands at the relevant verdict (`conflicted` / `unlinked`). PMs still see it and can act — the data issue is real even if the work obligation is waived.
- Work-completion math (numerator + denominator) filters by `obligationLevel !== TapObligationLevel.nr` **before** counting. NR addresses don't contribute to either side of the ratio. See [`project-completion.md`](project-completion.md).
- Work-queue UIs filter by the same predicate so NR addresses don't clutter the "what needs doing" view. Audit UIs can opt in to showing them.
- PMs can override any tap's level from the addresses tab. Flipping a tap from NR to Full re-exposes the address to rules 1–3 on the next read, which may flip the verdict AND bring the address into scope.

## Branch tap obligation

Separate from mainline obligation. Each branch tap carries its own obligation level on `BranchTapRef.obligationLevel` — two values for now:

| Level              | Meaning                                                            | Effect on completeness                                                       |
| ------------------ | ------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| **`requested`**  | Default. Operator discovered a branch; it must be traced.          | Normal Rule 1 + Rule 2 apply to this branch and its building tag (if any).   |
| **`not_requested`** | Operator flagged the branch as out-of-scope (sealed sub-line, yard drain, neighbor's pipe, etc.). | Branch is excluded from Rule 2 (full-trace) and does not contribute to the building roster. No `branch_*_not_inspected` / `_endpoint_not_reached` diagnostics emitted for it. |

Rules still applying to NotRequested branches:

- Conflicting declarations still detected (N taps declaring same triple is still an error, regardless of obligation).
- Unlinked detection still applies (an NR branch with no declaring tap is still a data-integrity issue worth surfacing, even if we don't demand a trace).
- The BranchStatus still exists in `addr.branches[]` for visibility; it just doesn't produce completeness-failure diagnostics.

Analogous to mainline NR: the operator is recording ground truth about infrastructure they don't need to fully inspect. Keeping it in the data model preserves audit + future re-scoping; removing it from obligations keeps completeness math honest.

PMs can override any branch tap's obligation from the address detail page.

## Error states

Each rule violation produces an error state. This section enumerates every state the system can derive from the rules above. Resolution paths describe the procedural response — what action (operator, crew, or PM) clears the state. How these states are presented in the UI is a separate concern — see the display spec (TBD).

Error states scope to the entity they're about: per-address, per-building, per-lateral, per-branch, or per-entry. An address can have multiple concurrent states across scopes.

### Address-level diagnostic surface

`AddressStatus` implements the standardized `Status<V, K>` primitive — see [`status-diagnostics.md`](status-diagnostics.md) for the interface definition, diagnostic shape, severity/resolver semantics, and rollup rules. This section is address-specific: the verdict enum, the kind enum, and the precedence ladder for deriving `status` from `diagnostics`.

#### Kinds emitted at this scope

The address-level flat view aggregates every descendant's diagnostics plus one address-native kind (`lateral_not_inspected`, which has no LateralStatus to live on). Full `AddressDiagnosticKind` enumeration is in [`status-diagnostics.md`](status-diagnostics.md) "Per-scope kind enums"; the keys drive `diagnosticCounts` for UI filters and badges.

Flattening rules (from the primitive, restated for quick reference):

- **Every** per-child failing state in the tables below produces a diagnostic entry on the owning address(es) — no silent omissions.
- Duplicates collapse by `(kind, target)` on the same address. An outbound branch's `endpoint_not_reached` surfaces on the parent address (`ownership: "outbound"`) AND on the destination address (`ownership: "inbound"`) — on two separate AddressStatus objects, once each.
- **Not a feed for PM action entries** (cleanout_request, jetting_request, etc.) — those live in `project-actions` and surface as action tags on the addresses tab. Diagnostics are rule violations; actions are work requests.

#### Verdict enum

```ts
type AddressVerdict = VerdictCore | "unlinked" | "conflicted";
// Expanded values:
//   "complete"        — no error-severity diagnostics
//   "incomplete"      — catch-all for inspection or reach gaps
//   "not_started"     — address exists structurally but no data yet (rare at this scope)
//   "pending_review"  — ALL error-severity diagnostics are PM-reviewable
//   "conflicted"      — ≥1 Conflicting declarations — blocks everything below
//   "unlinked"        — ≥1 Unlinked child, no conflicts

// NR is NOT a verdict. It's a scope modifier: `obligationLevel === TapObligationLevel.nr`
// marks the address as out-of-scope for completeness rules. NR addresses
// still derive a verdict from their diagnostics (normally `complete` because
// rules 1–3 don't emit diagnostics at NR obligation). Consumers filter by
// obligationLevel, not by verdict.
```

#### Status derivation

Precedence ladder — the first matching row wins. Same ladder regardless of obligation level (NR doesn't short-circuit; it just prevents Rule 1–3 diagnostics from being emitted):

| Priority | Condition                                                                                                      | Status           |
| -------- | -------------------------------------------------------------------------------------------------------------- | ---------------- |
| 1        | No `severity: "error"` diagnostics                                                                             | `complete`       |
| 2        | Any diagnostic with `kind` ending in `_conflicting_declarations`                                               | `conflicted`     |
| 3        | Any diagnostic with `kind` matching `_unlinked` or `_unlinked_*` (lateral or branch unlinked)                  | `unlinked`       |
| 4        | Every `error` diagnostic's `kind` ends in `_segment_edge_blocked_by_pending_review` or is `entry_pending_review` | `pending_review` |
| 5        | Otherwise                                                                                                      | `incomplete`     |

`conflicted` wins over `unlinked` because a conflict must be resolved (via Reject) before the child's attachment state is even well-defined. `unlinked` wins over `pending_review` because an orphan structure fails the completeness check regardless of any pending reviews. `pending_review` wins over `incomplete` only when every issue is PM-unblockable — mixing operator-owned issues with pending reviews stays `incomplete`.

NR addresses normally land at `complete` because rules 1–3 don't emit diagnostics at NR obligation. An NR address can still surface data-integrity issues (unlinked / conflicting-declarations diagnostics fire regardless of obligation), in which case it'll land at `conflicted` or `unlinked` like any other address — the data issue is real even if the work obligation is waived.

### Per-building

| State                      | Source | Derivation                                                                             | Resolution                                                                                          |
| -------------------------- | ------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **Foundation not reached** | Rule 1 | Building in the roster has no elected-accepted path from a serving lateral/branch to F | Re-inspect the lateral/branch reaching this building, or PM removes the building tag if over-tagged |

### Per-lateral

Applies to each lateralId declared by a mainline tap at the address, AND each lateralId attested by a lateral inspection (the latter may be `unlinked`). Segment-level errors on the lateral's route cause it to miss its endpoint when any segment fails to provide an edge — those errors are defined by the [continuation pairing](continuation-pairing.md) primitive, not here.

| State                        | Source            | Derivation                                                                                                                                                                                                      | Resolution                                                                      |
| ---------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **Not inspected**            | Rule 2            | Mainline tap declares the lateralId, no `lateral` inspection exists                                                                                                                                           | Operator inspects the lateral                                                   |
| **Endpoint not reached**     | Rule 2            | Elected inspections exist, no path reaches a real terminal (F/CAP, or PL at PL obligation)                                                                                                                    | Re-inspect the lateral to reach a terminal, or PM accepts the endpoint if valid |
| **Unlinked**                 | Parent declaration     | Lateral inspection exists at `(propertyId, lateralId)`, no mainline tap declares it                                                                                                                           | Retroactive tap on the mainline entry, mainline redo, or PM override            |
| **Conflicting declarations** | Parent declaration     | Mainline-tap reverse-lookup matches multiple elected non-QC-rejected taps for the same `(propertyId, lateralId)` pair — duplicate tap, two mainline runs declaring the same lateral, or ambiguous connection    | PM rejects the incorrect tap(s) via the normal Reject flow; winning tap stays; rejected taps fall out of the declaring set |

Plus segment-level errors from [`continuation-pairing.md`](continuation-pairing.md) — **Unpaired continuation**, **All attempts failed**, **Edge blocked by pending review** — applied to each segment on the lateral's route.

### Per-branch

Applies to every branch an address owns per Rule 2 — same-address (`parentPropertyId === property.id`), inbound cross-address (`parentPropertyId !== property.id`, destination here), and outbound (chain-rooted at a local lateral, destination elsewhere). Outbound branches surface on *both* the parent address's and the destination address's diagnostics with different `ownership` values; the underlying `BranchStatus` is the same object. Segment-level errors apply the same way as per-lateral.

| State                    | Source        | Derivation                                                                                | Resolution                                                                                |
| ------------------------ | ------------- | ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Not inspected**        | Rule 2        | Tap declared on a lateral or branch, no branch inspection matches                          | Operator inspects the branch                                                              |
| **Endpoint not reached** | Rule 2        | Branch inspection exists, no path reaches a real terminal                                 | Re-inspect the branch, or PM accepts the endpoint if valid                                |
| **Unlinked**             | Parent declaration | Branch inspection exists at `(propertyId, lateralId, branchId)`, no parent-inspection tap matches | Retroactive tap on parent inspection (lateral or branch), re-inspect parent, or PM override |
| **Conflicting declarations** | Parent declaration | Branch reverse-lookup matches multiple elected non-QC-rejected taps for the same `(destinationPropertyId, lateralId, branchId)` triple — at least one is wrong | PM rejects the incorrect tap(s) via the normal Reject flow; winning tap's inspection stays, rejected tap's inspection becomes unlinked |

Plus segment-level errors from [`continuation-pairing.md`](continuation-pairing.md) — **Unpaired continuation**, **All attempts failed** — applied to each segment on the branch's route.

### Per-entry

| State                 | Source          | Derivation                                                                               | Resolution                                                                   |
| --------------------- | --------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| **Pending PM review** | Effective state | Elected entry has effective state `pending` (operator questionable, no PM determination) | Accept, reject, or edit — see [`pm-review-process.md`](pm-review-process.md) |

### Not an error state

- **NR (not requested)** — address is excluded from scope, not a failure. See [Obligation levels](#obligation-levels).
- **Sidecar action entries** — `cleanout_request`, `jetting_request`, `customer_access` escalation, etc. are requests that get resolved by follow-up entries, not address-completeness errors. See [`project-actions.ts`](../../src/lib/infrastructure/project-actions.ts).
- **Redundant coverage** — a side-line candidate that reaches the same terminal as the main route isn't an error, just an alternative run through the same pipe. Classified out by the side-line derivation, not a completeness failure.

## Route derivation

Separate from the reachability rules. The pipe tree derives a "main route" and optional "side lines" from each lateral's elected segments. This is a transformation from graph data into a structured presentation of the canonical path through the pipe — it does not feed the completeness checks.

Edge inclusion follows the continuation pairing primitive — see [`continuation-pairing.md`](continuation-pairing.md). The graph used for route derivation only contains edges that actually provide connectivity. Unpaired continuations and segments with all attempts failed are omitted.

All segments on the same lateral ID represent the same physical pipe. Branching infrastructure is expressed via branch taps (B1, B2) or separate lateral IDs (L2, L3). Route derivation's job is to find the canonical path through that pipe and surface anything that branches off into uncharted territory.

### Main route selection

The main route is the best connected path from the source node (M for laterals, B for branches) to the highest-priority terminal: **F > CAP > PL**.

Computed via a **weighted DFS** that enumerates all simple paths from the source and picks the winner by:

1. **Terminal priority.** F always wins over CAP or PL when reachable. A path to F through two intermediates beats a direct path to PL.
2. **Recency.** When multiple paths reach the same terminal type, prefer the one composed of newer entries. A composite run from Apr 2 (`CO 1 → F` + `CO 1 → M`, stitching M → CO 1 → F) supersedes a direct `M → F` from Feb 18 — even though the older run is a shorter path. Intermediates discovered by newer runs (like a cleanout found between M and F) are part of the evolving understanding of the pipe, not side infrastructure.

If a newer composite and an older direct run both reach F, the composite's path is the main route. The older direct run is a historical artifact of the same pipe inspected before the intermediate was discovered — not a side connection.

Implementation: `deriveRoutes` in [`pipe-tree-view.tsx`](<../../src/app/(dashboard)/projects/[id]/pipe-tree-view.tsx>).

### Side lines

A side line is a **chain of edges branching off the main route** toward its own best terminal. Side lines are derived by the same weighted pathfinding used for the main route — applied recursively from each branch point over the subgraph not already claimed.

Derivation (recursive weighted pathfinding):

1. Mark every edge on the main route as claimed.
2. For each node on the main route, find unclaimed neighbors. Each is a branch point.
3. From each branch point, run the same weighted DFS as the main route — enumerate all simple paths, pick the winner by terminal priority (F > CAP > PL) and recency. Mark the winning path's edges as claimed.
4. The chosen side line's interior nodes are themselves potential branch points. Repeat from step 2 on those nodes, over whatever edges remain unclaimed.
5. Stop when no unclaimed edges remain reachable from any main-route or side-line node.

Every side line is thus a weighted path to its best terminal, not an arbitrary concatenation of leftover edges.

```text
Main:   M → CO 1 → F
Side:   CO 1 → CO 2 → CO 3 → CAP     # branches at CO 1, best terminal CAP
Side:   CO 2 → CO 4 → CAP            # branches at CO 2 (a node on the first side line)
```

Side line classifications:

- **Reaches a real terminal (F / CAP / PL at PL obligation).** Complete side line — real infrastructure. Example: main is `M → CO 1 → F`, side line is `CO 1 → CAP`. The CAP is a sealed-off branch at the cleanout junction.
- **Reaches the same terminal as the main route.** Not a side line — it's an alternative run through the same pipe. Example: main is `M → CO 1 → F`, and `CO 1 → F` exists as a direct edge from a different entry. Same pipe, same endpoint, no new information.
- **Reaches no terminal.** Endpoint not reached — the camera stopped short of a conclusive endpoint. Example: `CO 1 → CO 2 → CO RV` where CO RV isn't a recognized terminal.

**Broken chains.** Disconnected fragments not reachable from the source (e.g., `CO RV → CO 2` with no path back to M) are rooted at the fragment's starting point. Usually a data entry error or an access point used without an intermediate connection.

Implementation: `deriveRoutes` and `findBestPath` in [`pipe-tree-view.tsx`](<../../src/app/(dashboard)/projects/[id]/pipe-tree-view.tsx>). Main route and side lines share the same weighted pathfinding primitive; side lines run it over the unclaimed subgraph, recursively adding new branch points as they're discovered.

### What is NOT a side line

- **Superseded single runs.** `M → F` when the main route is `M → CO 1 → F`. The older run covered the same pipe (same source, same terminal, same lateral ID). Historical entry, not side infrastructure.
- **Reverse camera coverage.** `CO 1 → M` when `CO 1` and `M` are both on the main path. The operator pushed the camera backward to verify the segment between CO 1 and the manhole. Covers pipe already on the main route. Not a side line.
- **Source-to-terminal shortcuts.** Any edge where both endpoints are the source or a terminal (e.g., `M → PL`, `M → CAP`). Direct runs that the main route supersedes via a more detailed path. Historical noise.

## Topology hierarchy

```text
Mainline  ←  Lateral  ←  Branch
```

Laterals connect foundations to mainlines. Branches connect foundations to laterals. Branches never touch mainlines directly. See [`addresses-laterals-branches.md`](addresses-laterals-branches.md) for the full data-model vocabulary.

## Access point classification

Classified by graph role — what the node does in the reachability graph. "Terminal" ends a run; "junction" is a point along a run where the pipe continues through. Source-vs-intermediate is a role a junction plays in a specific run, not an intrinsic property, so it's not a classification.

The code only branches on terminal vs non-terminal ([`TERMINAL_TYPES`](../../src/lib/infrastructure/pipe-tree/helpers.ts) = `{F, CAP}`, plus `PL` at PL obligation).

| Code    | Name             | Role                     | Notes                                                                                                      |
| ------- | ---------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| **F**   | Foundation       | **Terminal (building)**  | Satisfies foundation-connection check. The ONLY foundation-connection marker.                              |
| **CAP** | Cap              | **Terminal**             | Physical end-of-pipe. Not a guess.                                                                         |
| **PL**  | Property Line    | **Conditional terminal** | Terminal at PL obligation; junction at Full obligation.                                                    |
| **EWZ** | End of Work Zone | **Inferred boundary**    | Project boundary without visual verification. Needs PM review to act as a terminal.                        |
| **M**   | Mainline         | **Junction**             | Public main connection point. Lateral source by convention, but the pipe continues through at graph level. |
| **MH**  | Manhole          | **Junction**             | Mainline access point. Pipe continues through.                                                             |
| **CB**  | Catch Basin      | **Junction**             | Storm inlet. Pipe continues through.                                                                       |
| **CO**  | Cleanout         | **Junction**             | Cleanout access point. A named CO can be PM-validated as a terminal; workflow not built.                   |
| **B**   | Branch tap       | **Junction**             | Tee point on a lateral. Pipe continues through.                                                            |

## Worked examples

See [`addresses-topology-examples.md`](addresses-topology-examples.md) — nine cases covering happy path, composite proof via cleanout, branch-cap pattern, multi-building success and failure, cross-address branch, orphaned branch, PL terminal at both obligation levels, and continuation pairing.

## Out of scope

- Mainline run completion — see [`mainline-completeness.md`](mainline-completeness.md)
- Project-level rollup reports — see [`project-completion.md`](project-completion.md)
- Operator worklist (UI concern)
- Per-entry result code semantics — see [`result-code-semantics.md`](result-code-semantics.md)
- PM action details — see [`pm-review-process.md`](pm-review-process.md)
