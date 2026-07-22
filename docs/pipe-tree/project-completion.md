---
implementedBy:
  - src/lib/infrastructure/pipe-tree/completion.ts
  - src/lib/infrastructure/pipe-tree/helpers.ts
  - src/lib/infrastructure/project-pace.ts
stability: current
---

# Project Completion

How the system decides whether a project is **done** and how far along it is. Ties together mainline segment completion and address completion into a single metric.

## The single number

```text
total = complete addresses + passing mainline segments
pool  = total addresses   + total mainline segments
pct   = total / pool * 100
```

Addresses are the bulk of any project's scope (typically 3–4× the mainline segment count), so the metric is **naturally address-heavy** without artificial weighting. If a project has 135 addresses and 44 mainline segments, addresses account for ~75% of the denominator. That's the correct ratio — address work IS the majority of the job.

Mainline contributes because incomplete or failing mainline segments represent real unfinished work. If 44 segments are known but only 40 pass, the 4 failures dilute the percentage. The PM has to either accept, re-elect, or re-inspect them — they don't get to ignore mainline problems and call the project done.

## What counts as "done"

### Address (work-complete when in-scope AND verdict complete)

Work-completion is a **derived predicate** combining scope with verdict:

```ts
const isWorkComplete = (addr: AddressStatus): boolean =>
  addr.obligationLevel !== TapObligationLevel.nr && addr.status === "complete";
```

- **In scope** (`obligationLevel !== TapObligationLevel.nr`) — the address is part of the work contract. NR addresses (not-requested) are waived; they're never work-complete because they were never work-in-scope.
- **Verdict complete** (`status === "complete"`) — no `severity: "error"` diagnostics. Every child obligation passing:
  1. **Foundations connected** — no `building_foundation_not_reached` diagnostics (every building in the roster has an F-reach path).
  2. **Fully traced** — no `lateral_*` / `branch_*` / `*_segment_*` error diagnostics (every owned lateral, branch, and segment reaches a terminal or contributes an edge).
  3. **Linked** — no `lateral_unlinked` / `branch_unlinked_*` / `*_conflicting_declarations` diagnostics (every child has exactly one declaring parent).
  4. **Reviewed** — no `entry_pending_review` or `*_edge_blocked_by_pending_review` diagnostics (every elected entry has PM determination).

`status` and `obligationLevel` are **orthogonal** — verdict is a data-integrity result, scope is a work-contract modifier. See [`addresses-topology-completeness.md`](addresses-topology-completeness.md) "NR (not requested)" for the separation.

See [`status-diagnostics.md`](status-diagnostics.md) for the primitive, [`addresses-topology-completeness.md`](addresses-topology-completeness.md) for the verdict derivation ladder, the full per-scope rules, building roster derivation, composite proofs, and worked examples.

### Mainline segment (passing when `status === "complete"`)

`MainlineSegmentStatus.status === "complete"` means continuation pairing produced a usable edge for this directional segment-key. See [`continuation-pairing.md`](continuation-pairing.md) for the verdict ladder.

Questionable segments need PM action (Accept flips to success; Elect picks a different run; re-inspect sends crew back). Unsuccessful segments need re-inspection or PM override. Neither count toward the passing total until resolved.

## What's in scope

### Addresses

An address enters the scope when **any** of:

- A mainline tap declares it (the operator found a lateral connection during mainline inspection).
- A lateral or branch inspection exists at it.
- A cross-address branch tap points to it from another property.

**Tap obligation levels** (Full / PL / NR) control inspection scope per address — the strictest across all taps at an address wins. NR addresses are **excluded from both numerator and denominator** — they're filtered out before the ratio is computed, never contributing to either side. Full and PL addresses stay in the denominator regardless of inspection results. See [`addresses-topology-completeness.md`](addresses-topology-completeness.md) "Obligation levels" for the full rule table including how PL replaces the foundation requirement.

### Mainline segments

Every directional segment-key with at least one elected entry is a mainline segment. Forward and reversal directions on the same physical pipe are separate segments (both can elect simultaneously). The total count is the number of distinct segment-keys, not the number of entries.

## Pace and timeline

Rates are computed **per-phase** — mainline work and lateral work happen in distinct project phases, so blending them into one rate dilutes both. Each rate uses only the days that included that type of work.

| Metric            | Formula                                                                             | Notes                                                                    |
| ----------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Work days         | Distinct submission dates with `status = submitted`                                 | Calendar days the crew actually worked                                   |
| Mainline runs/day | `passing mainline segments / days with mainline inspections`                        | Mainline-phase throughput                                                |
| Laterals/day      | `(complete laterals + complete branches) / days with lateral or branch inspections` | Lateral-phase throughput; branches collapsed in as offshoots             |
| Days remaining    | `max(mainline remaining / mainline rate, lateral remaining / lateral rate)`         | Bottleneck of the two phases; null when no work started, 0 when complete |

Days remaining is the **max** of both projections because the project isn't done until both workstreams finish. A project with 2 days of mainline left and 15 days of laterals left has ~15 days remaining.

## Archive

Archiving is a visibility toggle on `Project.active` (default `true`), not a data operation. An archived project (`active = false`) is hidden from default views but fully functional — operators can still submit, PMs can still review, completion stats still compute. If an operator submits to an archived project, it auto-unarchives.

## What this spec does NOT cover

- **Mainline PM review workflow** — manhole review, chain candidates, topology-axis quality checks. See [`mainline-completeness.md`](mainline-completeness.md). Aspirational; not implemented.
- **Needs-review bucket** — EWZ and designated-CO terminals that should be separated from plain incomplete.
- **Per-operator completion attribution** — who completed which addresses, for leaderboard or accountability. Currently tracked via submission → entry → address, but no rollup exists.
