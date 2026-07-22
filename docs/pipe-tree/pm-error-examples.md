# PM error walkthrough

The pipe-tree query layer derives an address's completeness from the
entries operators submit in the field. When the rules don't compute
cleanly — a chain that doesn't reach a terminal, two parents claiming
the same branch, a continuation entry with no original attempt — the
system surfaces the gap as a typed diagnostic on the address.

This doc enumerates every address-level diagnostic the system emits
today, paired with its trigger and the PM action currently recommended
for resolving it. The six groups below (Conflicting / Unlinked /
Reach failure / Continuation issue / Not inspected / Pending review)
mirror the chip taxonomy on the project detail page. Sidecar action
chips and per-entry result codes follow at the end. Mainline-side
diagnostics live outside this doc — their primitives ([election](election.md),
[continuation pairing](continuation-pairing.md)) are spec'd, but a
PM-facing review surface for mainline doesn't exist yet.

The actions listed are what the system *currently* does. Read each
row and watch for places where your instinct says "I would have
wanted to…" or "I thought it would be…" — those are where the
system's mental model and yours diverge, and they're the most useful
places to mark up in the margins for follow-up.

## Conflicting — child claimed by multiple parents

Conflicts must be resolved before the child's attachment state is even
well-defined. PMs reject the wrong tap(s); the winning tap stays.

| Kind | Trigger | Today's recommended action |
| ---- | ------- | -------------------------- |
| `lateral_conflicting_declarations` | N mainline taps declare the same `(propertyId, lateralId)` — duplicate Tap row, two competing mainline inspections, or genuinely ambiguous connection. | **Reject** the incorrect tap(s). Winning tap stays; rejected fall out of the declaring set — if zero remain, lateral becomes `lateral_unlinked` and gets its own resolution path. |
| `branch_conflicting_declarations` | N parent taps declare the same `(destinationPropertyId, lateralId, branchId)` triple. A physical branch exists in exactly one place with one ID; multiple parents claiming it means at least one is wrong. | **Reject** the incorrect tap(s). Winning inspection stays; rejected tap's inspection becomes `branch_unlinked_*` and gets its own path. |

## Unlinked — child has no (valid) declaring parent

A real inspection exists but nothing declares it. PMs add the missing tap,
re-inspect a parent, or accept as a one-off orphan override.

| Kind | Trigger | Today's recommended action |
| ---- | ------- | -------------------------- |
| `lateral_unlinked` | Lateral inspection at `(property, lateralId)` exists; no mainline-tap row declares that pair. | **Edit** the mainline entry to add the missing tap, **Accept** the orphan if the lateral taps off an out-of-scope main, or request mainline redo. |
| `branch_unlinked_direct` | Branch inspection exists; no parent tap declares its triple at all. `declaringTaps: []`. | **Edit** a parent inspection to add the declaring tap, **Accept** the orphan if valid, or re-inspect the parent. |
| `branch_unlinked_transitive` | Branch declared by a parent that is itself unlinked. | Resolve the parent's unlinkage (its own resolution path) — this branch re-derives automatically on next read. |
| `branch_unlinked_rootless_chain` | Branch chain walks up through declaring taps but never reaches a lateral — the chain's topmost node is unlinked. | **Edit** the chain's topmost node to add a mainline-tap declaration, re-inspect the root, or **Accept** one of the chain nodes as an orphan override. |

## Reach failure — endpoint or foundation not reached

The work landed somewhere short of where the rules require. PMs accept
unsuccessfuls if the endpoint is genuinely valid, or send the crew back.

| Kind | Trigger | Today's recommended action |
| ---- | ------- | -------------------------- |
| `lateral_endpoint_not_reached` | Lateral chain doesn't terminate at a valid terminal (`F` / `CAP` / `PL` per obligation). | **Accept** an unsuccessful entry if the endpoint is actually valid (PL override, meaningfully-designated CO, etc.); otherwise operator re-inspects. |
| `branch_endpoint_not_reached` | Branch chain doesn't terminate at a valid terminal. | **Accept** if endpoint is valid; otherwise operator re-inspects. |
| `building_foundation_not_reached` | A building in the address roster doesn't have a path from M to F via the inspected network. | **Edit** the lateral/branch to remove the over-tagged building if the structure doesn't actually use the sewer; otherwise operator re-inspects to reach F. |
| `lateral_segment_all_attempts_failed` | Every elected attempt (original + continuations) on the segment came back unsuccessful — no successful attempt landed. | **Accept** an unsuccessful entry if it's ground truth; otherwise operator re-inspects. |
| `branch_segment_all_attempts_failed` | Same, on a branch segment. | **Accept** if ground truth; otherwise operator re-inspects. |

## Continuation issue — bare continuation with no original attempt

A continuation entry exists for a segment, but no original attempt does. The
continuation is unpaired and can't carry the segment alone.

| Kind | Trigger | Today's recommended action |
| ---- | ------- | -------------------------- |
| `lateral_segment_unpaired_continuation` | Continuation entry exists on a lateral segment; no original-attempt entry is elected on the same directional segment-key. | **Reject** the standalone continuation if the claim is wrong; otherwise crew adds an original-attempt entry. |
| `branch_segment_unpaired_continuation` | Same, on a branch segment. | **Reject** if wrong; otherwise crew adds an original. |

## Not inspected — known to exist, no inspection yet

Crew work item, not a PM decision. Surfaces here so PMs see the gap.

| Kind | Trigger | Today's recommended action |
| ---- | ------- | -------------------------- |
| `lateral_not_inspected` | A mainline tap declares a lateral at `(property, lateralId)`, but no lateral inspection exists for that pair. | None — crew inspects the lateral. |
| `branch_not_inspected` | A parent tap declares a branch, but no branch inspection exists. | None — crew inspects the branch. |
| `lateral_segment_not_inspected` | Address has a lateral inspection but a segment within its chain is missing. | None — crew inspects the segment. |
| `branch_segment_not_inspected` | Same, on a branch segment. | None — crew inspects the segment. |

## Pending review — PM-unblockable, awaiting decision

Either a single questionable entry, or an edge whose elected entry is
questionable. Same primary action: review and decide.

| Kind | Trigger | Today's recommended action |
| ---- | ------- | -------------------------- |
| `entry_pending_review` | An entry's `resultCode` is `questionable` and `qcStatus` is unset. | **Accept** (trust the run), **Reject** (don't trust — crew re-inspects), or **Flag** (defer). |
| `lateral_segment_edge_blocked_by_pending_review` | A lateral segment's elected entry is `questionable` — the edge can't be considered valid until reviewed. | **Accept** or **Reject** the pending entry — review unblocks the edge or reveals the true state (unpaired / failed). |
| `branch_segment_edge_blocked_by_pending_review` | Same, on a branch segment. | Accept / Reject the pending entry. |

## Sidecar action chips (not topology errors)

Rendered as a separate chip strip on the addresses tab. These are
action-tracker bookkeeping — work the operator requested or that escalated —
not rule violations.

| Chip | Trigger | What happens today |
| ---- | ------- | ------------------ |
| Cleanout request | A `lateral_cleanout_request` or `branch_cleanout_request` entry exists at the address. | Fulfilled via a corresponding `lateral_cleanout_install` / `branch_cleanout_install` entry. |
| Jetting request | A `lateral_jetting_request` / `branch_jetting_request` / `mainline_jetting_request` entry exists. | Fulfilled via a corresponding `*_jetting` resolution entry. |
| Customer-access escalation | Multiple `customer_access` attempts have failed at the address (escalation threshold met). | PM decides next step (skip, force entry, schedule appointment). |

## Result-code semantics — per-entry, per-operator

Operator picks one of three at entry time. Every PM action above lives
downstream of these.

| Code | Meaning | What the PM sees |
| ---- | ------- | ---------------- |
| `success` | Operator landed at the right endpoint. | Counts toward completion immediately. PM rarely interacts. |
| `questionable` | Operator unsure — needs PM judgment. | Surfaces as `entry_pending_review`. PM Accepts / Rejects / Flags. |
| `unsuccessful` | Operator hit a definitive blocker (tree root, full of grease, equipment limit, terminal access denied, etc.). | Doesn't count toward completion until PM Accepts (and only if the endpoint is genuinely valid). |

## Questions to seed into the conversation

- **Hesitation watch.** Where did the PM pause on actions you'd think are
  unambiguous? That's the curated-process surface you don't yet know about.
- **Phrase capture.** Note the PM's exact words for each error state — they
  often hand you the terminology that belongs in the next closed-set enum
  (e.g., "stub" vs "termination", "blocker" vs "obstruction").
- **Label clarity.** "Was this label clear before I explained it?" If a
  kind label reads ambiguously, the rename signal lives in the PM's first
  attempt to describe it back to you.
- **Curated-process candidates.** If the PM describes a multi-step recipe
  ("first I check X, then I do Y, then Z") for any state above — that's a
  curated process worth capturing even rough. The recipe is the macro;
  base actions (Accept / Reject / Flag) are the building blocks.
- **Upstream-vs-downstream.** For each error state, ask: "could the operator
  have known this at entry time?" The yes-answers are candidates for new
  input-time fields (lookup-backed, not booleans); the no-answers stay as
  PM deltas.
