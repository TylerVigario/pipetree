---
implementedBy:
  - src/lib/infrastructure/pipe-tree/helpers.ts
  - src/app/(dashboard)/projects/[id]/pipe-tree-view.tsx
stability: current
---

# PM Review Process — Actions on Entries

Per-entry PM actions and how they interact with election, topology, and completeness. The pipe tree is the review surface — PMs resolve issues inline on the Mainline and Addresses tabs using these actions.

## Rules

1. **One action, one concern.** Each action resolves exactly one thing.
2. **Every action is audited.** One `Event` row per action with `targetType = submission_entry`, `targetId = <entry id>`, and a payload that snapshots the typed-child read shape via `{ before, after }` (for updates), `{ previousQcStatus, notes? }` (for accept/reject), or `{ completed }` (for verification toggles). See `docs/platform/audit.md` for the full per-action payload contract.
3. **Actions are reversible.** Reversals are new audit rows, never rewrites of history.
4. **Operator data is preserved.** `resultCode` reflects what the operator observed in the field. PMs never change it — they override it via `qcStatus`.
5. **PM-plus only** — `session` auth with role `admin` or `manager`. Service tokens are scoped to data input from the companion app for now; PM actions live in the webapp UI.
6. **Operators own their submissions.** They can unlock and edit their own entries at any time. The lock is a safeguard against accidental changes after submission, not a permission boundary. PM+ can edit any entry via the API regardless of lock state.

## PM determination — the override layer

Two independent layers decide whether an entry contributes to the infrastructure graph:

| Layer        | Field        | Who writes it          | What it means                                                                                          |
| ------------ | ------------ | ---------------------- | ------------------------------------------------------------------------------------------------------ |
| **Operator** | `resultCode` | Operator at entry time | What they observed: success, questionable, unsuccessful                                                |
| **PM**       | `qcStatus`   | PM during review       | Override: `QcStatus.accepted`, `QcStatus.rejected`, `QcStatus.flagged`, or null (defer to operator) |

`qcStatus` carries both the PM's correctness determination (accepted/rejected) and the attention marker (flagged). These are sequential, not simultaneous — a flagged entry resolves into accepted or rejected when the PM decides.

The topology and completeness layers read the **effective state**, not `resultCode` directly:

| `resultCode` | `qcStatus`            | Effective state | Contributes to graph | PM action required |
| ------------ | --------------------- | --------------- | -------------------- | ------------------ |
| success      | null                  | accepted        | Yes                  | No                 |
| success      | `QcStatus.accepted`   | accepted        | Yes                  | —                  |
| success      | `QcStatus.rejected`   | rejected        | No                   | —                  |
| success      | `QcStatus.flagged`    | accepted        | Yes                  | PM reviewing       |
| unsuccessful | null                  | rejected        | No                   | No                 |
| unsuccessful | `QcStatus.accepted`   | accepted        | Yes                  | —                  |
| unsuccessful | `QcStatus.rejected`   | rejected        | No                   | —                  |
| unsuccessful | `QcStatus.flagged`    | rejected        | No                   | PM reviewing       |
| questionable | null                  | pending         | No                   | **Yes**            |
| questionable | `QcStatus.accepted`   | accepted        | Yes                  | —                  |
| questionable | `QcStatus.rejected`   | rejected        | No                   | —                  |
| questionable | `QcStatus.flagged`    | pending         | No                   | PM reviewing       |

Derivation: `QcStatus.accepted` → accepted. `QcStatus.rejected` → rejected. `QcStatus.flagged` or null → derive from `resultCode` (success → accepted, unsuccessful → rejected, questionable → pending).

**Any determination can be flipped.** A PM can reject a success entry (video contradicts the claim), accept an unsuccessful entry (operator was wrong about the result), or change their mind on a questionable entry. Setting `qcStatus` back to null restores the operator default.

## The actions

| Action     | What it does                                                    | Applies to           | Election effect                                          | State                                              |
| ---------- | --------------------------------------------------------------- | -------------------- | -------------------------------------------------------- | -------------------------------------------------- |
| **Accept** | `qcStatus` → `QcStatus.accepted`                                | any inspection entry | None                                                     | Built — `PATCH /api/entries/{entryId}/accept`      |
| **Reject** | `qcStatus` → `QcStatus.rejected`                                | any inspection entry | Rejected entry excluded; next sibling wins at query time | Built — `PATCH /api/entries/{entryId}/qc`          |
| **Edit**   | Modify operator-entered data fields (wrong MH id, typo, etc.)   | any finalized entry  | Query layer re-groups into new scope on next read        | Built — `PATCH /api/submissions/{id}/<type>/{entryId}` (per-type) |
| **Flag**   | `qcStatus` → `QcStatus.flagged`; PM-facing attention marker     | any inspection entry | None — effective state still derives from `resultCode`   | Built — `PATCH /api/entries/{entryId}/qc`          |

## When to use which

| Situation                                              | Action                     |
| ------------------------------------------------------ | -------------------------- |
| Questionable run, PM trusts it                         | Accept                     |
| Questionable run, PM doesn't trust                     | Reject (crew re-inspects)  |
| Success run, video contradicts the claim               | Reject (crew re-inspects)  |
| Unsuccessful run, PM sees they actually reached target | Accept                     |
| Success run with wrong `fromId` / `toId` / other data  | Edit                       |
| PM sees something concerning, not ready to resolve     | Flag                       |
| PM changes their mind on a previous accept/reject      | Flip `qcStatus`            |
| PM wants to restore operator default                   | Clear `qcStatus` to null   |

## Resolving completeness error states

The completeness layer surfaces typed `Diagnostic<K>` entries on every failing child of an address — see [`status-diagnostics.md`](status-diagnostics.md) for the shape and [`addresses-topology-completeness.md`](addresses-topology-completeness.md) + [`continuation-pairing.md`](continuation-pairing.md) for the per-scope kinds. Every diagnostic carries its own `severity` and `resolver` fields; this table reverse-indexes them: given a `kind`, which PM action is the primary path?

Operator-owned diagnostics (resolver: `operator`) route to the crew worklist — re-inspecting is the fix, not a PM action. They're included here so the PM UI can offer "send back to operator" instead of a misleading direct button.

| Diagnostic `kind`                         | Scope    | Severity | Resolver   | Primary PM actions                                                                                                                           |
| ----------------------------------------- | -------- | -------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `entry_pending_review`                    | entry    | error    | `pm`       | **Accept** (trust the run), **Reject** (don't trust — crew re-inspects), **Flag** (defer)                                                    |
| `lateral_endpoint_not_reached`            | lateral  | error    | `operator` | **Accept** an unsuccessful entry if the endpoint is actually valid (PL override, meaningfully-designated CO, etc.); otherwise operator re-inspects |
| `branch_endpoint_not_reached`             | branch   | error    | `operator` | **Accept** if endpoint is valid; otherwise operator re-inspects                                                                              |
| `building_foundation_not_reached`         | building | error    | `operator` | **Edit** the lateral/branch to remove the over-tagged building if the structure doesn't actually use the sewer; otherwise operator re-inspects to reach F |
| `lateral_not_inspected`                   | lateral  | error    | `operator` | None — crew inspects the lateral                                                                                                             |
| `branch_not_inspected`                    | branch   | error    | `operator` | None — crew inspects the branch                                                                                                              |
| `*_segment_not_inspected`                 | segment  | error    | `operator` | None — crew inspects the segment                                                                                                             |
| `lateral_unlinked`                        | lateral  | error    | `pm`       | **Edit** the mainline entry to add the missing tap, **Accept** the orphan if the lateral taps off an out-of-scope main, or request mainline redo |
| `branch_unlinked_direct`                  | branch   | error    | `pm`       | **Edit** a parent inspection to add the declaring tap, **Accept** the orphan if valid, or request parent re-inspection                       |
| `branch_unlinked_transitive`              | branch   | error    | `pm`       | Resolve the parent's unlinkage (its own resolution path) — this branch's status re-derives automatically on next read                         |
| `branch_unlinked_rootless_chain`          | branch   | error    | `pm`       | **Edit** the chain's topmost node to add a mainline-tap declaration, re-inspect the root, or **Accept** one of the chain nodes as an orphan override |
| `lateral_conflicting_declarations`        | lateral  | error    | `pm`       | **Reject** the incorrect mainline tap(s). Winning tap stays; rejected taps fall out of the declaring set — if zero remain, the lateral becomes `lateral_unlinked` and gets its own resolution path. |
| `branch_conflicting_declarations`         | branch   | error    | `pm`       | **Reject** the incorrect tap(s). Winning tap's inspection stays; rejected tap's inspection becomes one of the `branch_unlinked_*` kinds and gets its own resolution path. |
| `*_segment_unpaired_continuation`         | segment  | error    | `operator` | **Reject** the standalone continuation if the claim is wrong; otherwise crew adds an original-attempt entry                                  |
| `*_segment_all_attempts_failed`           | segment  | error    | `operator` | **Accept** an unsuccessful entry if ground truth; otherwise crew re-inspects                                                                 |
| `*_segment_edge_blocked_by_pending_review`| segment  | error    | `pm`       | **Accept** or **Reject** the pending entry — review unblocks the edge or reveals the true state (unpaired / failed)                          |
| `manhole_unreviewed_candidate`            | manhole  | error    | `pm`       | **Review** the manhole — pick a resolution (`dead_end`, `out_of_scope`, `top_of_line`, `junction_confirmed`) or open a follow-up             |
| `manhole_review_pending`                  | manhole  | warning  | `pm`       | Close the `follow_up_operator` / `investigate_scheduled` resolution when the answer arrives                                                  |
| `manhole_chain_signature_changed`         | manhole  | warning  | `pm`       | Re-review — the chain has changed since the prior resolution; confirm the closure still holds                                                |

Notes:

- `*_segment_*` kinds apply uniformly across lateral / branch / mainline segments — the `*` is the pipe-type prefix (`lateral`, `branch`, `mainline`). The primary PM action is the same regardless of pipe type.
- The **Severity** + **Resolver** columns mirror the fields on every emitted `Diagnostic` so consumers can filter without re-deriving. UIs color by severity; routing decisions key off resolver.
- Multi-step resolutions (e.g. `*_conflicting_declarations` → PM rejects one tap → resulting state is `*_unlinked` the PM then accepts) surface as a sequence of diagnostics on the address; resolving the first reveals the next.
- **Edit** appearing above means the per-type PATCH route — see [`entry-api-surface.md`](../entry/entry-api-surface.md). Typical Unlinked edits are adding a Tap row to the parent's `taps` input.
- Address-level verdicts (`unlinked`, `conflicted`, `pending_review`, `incomplete`) aren't in this table — they're rollups derived via the precedence ladder in [`addresses-topology-completeness.md`](addresses-topology-completeness.md) and resolve when the per-child states they aggregate resolve.
- The project detail page (Addresses + Mainline tabs) collapses these kinds into six PM-action-equivalence groups for the **tab-header rollup + filter chips**. The grouping is the visual mirror of this table — kinds that share a primary PM action sit in the same group. The per-**row** chip strip renders synthesis-layer ActionItems (`ActionItemChips`), not the raw groups. See [`project-detail-page.md`](project-detail-page.md) "Diagnostic chip collapse". The address detail page likewise surfaces these via its **Action items** section (synthesis layer — see [`action-items.md`](action-items.md)), which preserves per-target context on drill-in. (Earlier drafts described a per-kind "Issues section"; the shipped page renders ActionItems.)

## Per-action details

### Accept

Sets `qcStatus = QcStatus.accepted` on an inspection entry. The entry's effective state becomes accepted regardless of the operator's `resultCode`.

- Works on any inspection entry — success (explicit confirmation), unsuccessful (PM override), or questionable (PM decision).
- **Does not change `resultCode`.** The operator's original observation is preserved.
- Audit: `Event` row with action `submission_entry_accepted`, payload `{ previousQcStatus, notes? }`.
- Reversible: set `qcStatus` to `QcStatus.rejected` to flip, or null to restore operator default.

### Reject

Sets `qcStatus = QcStatus.rejected` on an inspection entry. The entry's effective state becomes rejected — it does not contribute to the infrastructure graph. Rejected entries naturally form the re-inspect worklist.

- Works on any inspection entry — success (PM says video contradicts), unsuccessful (explicit confirmation), or questionable (PM decision).
- **Does not change `resultCode`.** The operator's original observation is preserved.
- Audit: `Event` row with action `submission_entry_rejected`, payload `{ previousQcStatus, notes? }`.
- Reversible: set `qcStatus` to `QcStatus.accepted` to flip, or null to restore operator default.
- Address-side effects cascade naturally: if the rejected entry was the only topology-contributing inspection for a lateral, the lateral drops from the pipe tree. The address may flip from done to incomplete.

### Edit

`PATCH /api/submissions/{id}/<type>/{entryId}` — typed entry PATCH (one route per entry type — `mainline-inspections`, `lateral-inspections`, `customer-accesses`, etc.) with `canAccessOwn` auth.

- Updates specified fields in place. Supports optimistic locking via `updatedAt`.
- `Event` row with action `submission_entry_updated`, payload `{ before, after }` — full typed-child snapshots; the audit reader computes the diff at render time.
- No explicit election re-run needed. Election is computed at query time from `createdAt`, so edits to segment-key fields cause the query layer to re-group the entry into its new scope on the next read.
- Works on locked submissions — `canAccessOwn` passes for PM+ regardless of lock state. Audit records the post-lock edit so history is clear.

### Flag

`PATCH /api/entries/{entryId}/qc` — body: `{ qcStatus: QcStatus.flagged, qcNotes?: string }`.

- PM-facing attention marker. **Does NOT override `resultCode`.** Flagged entries derive their effective state from the operator's result code — a flagged success still contributes, a flagged questionable is still pending.
- Flag is a stepping stone: the PM marks something for later review, then resolves it by accepting, rejecting, or clearing.
- Audit: `Event` row with action `submission_entry_updated` and payload `{ before, after }` carrying the qcStatus transition (the dedicated `submission_entry_accepted` / `_rejected` actions are reserved for those specific state transitions; flag falls under the generic update).

### Re-inspect

Not a separate action. Rejected entries naturally form the re-inspect worklist — filter elected entries where effective state is `rejected` and you have the list of segments the crew needs to redo. When the replacement inspection lands, it enters normal election (newest wins by default) and the scope has a usable canonical run again.

## Interaction with topology and completeness

The topology and completeness layers consume the **effective state** of each elected entry. See [`result-code-semantics.md`](result-code-semantics.md) for the canonical truth table. See [`addresses-topology-completeness.md`](addresses-topology-completeness.md) Rule 3 for how elected success gates both checks.

Only entries whose effective state is `accepted` contribute to the infrastructure graph. Entries with effective state `rejected` or `pending` are excluded from both topology and completeness math.

- **Accept** — effective state becomes accepted. Entry now contributes to both topology and completeness.
- **Reject** — effective state becomes rejected. Entry drops from both layers. The next eligible sibling in the same scope wins canonicality at query time. If no eligible entries remain, the scope has no canonical run and the address may flip from done to incomplete.
- **Edit** — segment-key change causes the query layer to re-group the entry into its new scope on next read.
- **Flag** — no effect on effective state. Derives from `resultCode` as if `qcStatus` were null.

## Audit trail

Every PM action writes one `Event` row via `recordEvent()` with
`targetType = submission_entry`, `targetId = <entry id>`, and an
action + payload pair from the table below.

| PM action      | `EventAction`                                     | Payload                                       |
| -------------- | ------------------------------------------------- | --------------------------------------------- |
| Accept         | `submission_entry_accepted`                       | `{ previousQcStatus, notes? }`                |
| Reject         | `submission_entry_rejected`                       | `{ previousQcStatus, notes? }`                |
| Flag           | `submission_entry_updated`                        | `{ before, after }` carrying the qcStatus transition |
| Edit           | `submission_entry_updated`                        | `{ before, after }` full typed-child snapshots |
| Video toggle   | `submission_entry_video_received`                 | `{ completed }`                               |
| Map toggle     | `submission_entry_map_updated`                    | `{ completed }`                               |

The QC actions are distinct so the audit reader can render each
verbatim ("Accepted by alice 10m ago") without parsing payload to
pick a label. Flag stays under the generic update action because
no dedicated transition exists for it — the dotted display label
in the reader resolves via `EventActionLabel` either way. See
`docs/platform/audit.md` for the per-action payload schemas.

## Video & map tracking

Separate from correctness review. Two verification steps on each
inspection typed child (`MainlineInspection`, `LateralInspection`,
`BranchInspection`) track PM operational obligations — only
inspections go through this flow, action entries don't:

| Step            | Column pair                           | What it confirms                                 |
| --------------- | ------------------------------------- | ------------------------------------------------ |
| `videoReceived` | `videoReceivedBy` / `videoReceivedAt` | Video file located and archived                  |
| `mapUpdated`    | `mapUpdatedBy` / `mapUpdatedAt`       | Client infrastructure map updated for this entry |

API: `PATCH /api/entries/{entryId}/verify` — body: `{ step: "videoReceived" | "mapUpdated", completed: boolean }`. The route reads `entryType` on the base row and dispatches the write to the matching inspection child; non-inspection types are rejected. Audited via `recordEvent` with action `submission_entry_video_received` or `submission_entry_map_updated` (chosen by `step`) and payload `{ completed }`. Session-only PM+.

The Review tab on the project detail page shows a project-scoped list of elected inspection entries filtered by `videoReceivedAt` and `mapUpdatedAt`. Review status does not gate project completion — it runs in parallel as a PM housekeeping concern. See [`project-completion.md`](project-completion.md).

**Visual-mode entries are excluded** from the Review tab's video-receipt checklist. Surface-only inspections never had video to receive, so they'd otherwise sit on the list forever. They still appear on the Mainline / Addresses tabs with the `VISUAL` chip. See [`../entry/visual-inspection-mode.md`](../entry/visual-inspection-mode.md).

When an entry loses election or gets rejected, its verification state is abandoned. The replacement starts fresh.

## Out of scope

- Bulk / batch actions (aggregation UX, not new per-entry actions)
- Operator draft autosave rules (doc starts after finalization)
- Mainline manhole review (see [`mainline-completeness.md`](mainline-completeness.md))
- Submission lock/unlock (UI safeguard against accidental edits — operators can unlock their own, not a review action)
