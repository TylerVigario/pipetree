# Documentation index

The specs below trace the data's lifecycle: an operator records something (Input), the record settles into a typed shape (Primitives), it transitions through draft / submit / lock / edit (Lifecycle), the query layer derives a graph (Query), and PM-facing surfaces synthesize that graph into completion + action state (Synthesis). Platform, Architecture, and Operations are cross-cutting — they show up at every stage.

Use this as a reading order for end-to-end onboarding, or as a routing table when picking where a new spec belongs.

## Input — operator entry surface

How operators record data in the field. Owned by `entry-form.tsx` + `submission-editor.tsx` + `entries/<kind>.tsx`.

- [`entry/entry-form.md`](entry/entry-form.md) — 20 typed entry forms; per-kind field visibility, defaults, FK-id-end-to-end contract.
- [`entry/entry-picker.md`](entry/entry-picker.md) — kind-selection modal: container, layout, search + static grouping, keyboard.
- [`entry/photo-capture.md`](entry/photo-capture.md) — slot system, requirements, draft → entry reassignment, optimistic update.
- [`entry/carryforward.md`](entry/carryforward.md) — what data carries from previous entry; "wrong-once trumps right-many".
- [`entry/access-point-scoping.md`](entry/access-point-scoping.md) — how the AP-id suggestion dropdown scopes by address.

## Primitives — data shapes & vocabulary

The typed building blocks every other layer references. Read these first when a higher layer's behavior surprises you.

- [`entry/entry-storage.md`](entry/entry-storage.md) — DB schema (CTI children + Property aggregate), I/O shape, CTI discipline.
- [`pipe-tree/addresses-laterals-branches.md`](pipe-tree/addresses-laterals-branches.md) — tuple-matching rules binding `SubmissionEntry` and `Tap` rows.
- [`pipe-tree/result-code-semantics.md`](pipe-tree/result-code-semantics.md) — operator result codes + topology-vs-completeness distinction.
- [`pipe-tree/status-diagnostics.md`](pipe-tree/status-diagnostics.md) — the `Status<V, K>` / `Diagnostic<K>` primitive used by every status emitter.
- [`pipe-tree/status-diagnostics-examples.md`](pipe-tree/status-diagnostics-examples.md) — case-by-case worked walkthroughs for the primitive across scopes.

## Lifecycle — state transitions

Draft / submit / lock / edit / conflict — how a record changes after the operator hits save.

- [`entry/entry-api-surface.md`](entry/entry-api-surface.md) — typed per-type POST / PATCH / DELETE endpoints + submit validation gates.
- [`entry/multi-device-editing.md`](entry/multi-device-editing.md) — polling + nested-path field-level optimistic locking + conflict modal contract.

## Query — read-side rules

How the query layer derives the pipe tree from raw entries. Pure; no PM action lives here.

- [`pipe-tree/election.md`](pipe-tree/election.md) — query-time election primitive; newest `createdAt` in scope wins.
- [`pipe-tree/election-examples.md`](pipe-tree/election-examples.md) — case-by-case worked walkthroughs for the election rule.
- [`pipe-tree/continuation-pairing.md`](pipe-tree/continuation-pairing.md) — segment-level pairing → `SegmentStatus`.
- [`pipe-tree/continuation-pairing-examples.md`](pipe-tree/continuation-pairing-examples.md) — case-by-case worked walkthroughs for each row of the verdict-derivation ladder.
- [`pipe-tree/mainline-completeness.md`](pipe-tree/mainline-completeness.md) — chain graph, manhole review, topology vs quality axes.
- [`pipe-tree/addresses-topology-completeness.md`](pipe-tree/addresses-topology-completeness.md) — foundation-connection + full-trace rules for each address.
- [`pipe-tree/addresses-topology-examples.md`](pipe-tree/addresses-topology-examples.md) — case-by-case worked walkthroughs (test-oracle style).

## Synthesis — PM-facing surfaces

What the query layer's output becomes for the project manager: action items, completion rollups, drill-in pages.

- [`pipe-tree/pm-review-process.md`](pipe-tree/pm-review-process.md) — per-entry PM actions + the qcStatus × resultCode effective-state matrix.
- [`pipe-tree/project-completion.md`](pipe-tree/project-completion.md) — project-level rollup math + pace.
- [`pipe-tree/action-items.md`](pipe-tree/action-items.md) — action-tracker bookkeeping.
- [`pipe-tree/address-detail-page.md`](pipe-tree/address-detail-page.md) — per-address drill-down sections, tabs, URL routing.
- [`pipe-tree/project-detail-page.md`](pipe-tree/project-detail-page.md) — project page tabs, diagnostic groups, sidecar action chips.

## Platform — cross-cutting infrastructure

Concerns that aren't tied to any one lifecycle stage.

- [`platform/auth.md`](platform/auth.md) — session strategy, role system, password / CSRF / rate-limit posture.
- [`platform/service-tokens.md`](platform/service-tokens.md) — machine identity for the truck workstation companion app.
- [`platform/api-conventions.md`](platform/api-conventions.md) — error shape, pagination, filtering, status codes, naming.
- [`platform/audit.md`](platform/audit.md) — append-only `Event` table, no-FK polymorphism, payload conventions, the audit overhaul series contract.
- [`platform/file-storage.md`](platform/file-storage.md) — on-disk path layout, image variants, file serve route, lifecycle.
- [`platform/attachments.md`](platform/attachments.md) — submission-attached files (map, JSA, photos).

## Architecture — code organization

How the code is laid out. Distinct from "what the system does" — these specs are about file boundaries, not behavior.

- [`architecture/entry-kind-modules.md`](architecture/entry-kind-modules.md) — per-entry-kind UI code lives in `entries/<kind>.tsx`; orchestrators dispatch.
- [`architecture/submission-editor-modules.md`](architecture/submission-editor-modules.md) — submission-editor.tsx decomposition (helpers, entry-row, hook deferral).
- [`architecture/submission-editor-state.md`](architecture/submission-editor-state.md) — how the submission editor's React state is owned, mutated, and synced (Zustand store + reducer).

## Operations — tooling

Day-to-day commands and environment notes.

- [`cli.md`](cli.md) — npm scripts and what each does.
- [`deployment.md`](deployment.md) — prod environment, build, systemd.
- [`testing.md`](testing.md) — test layout and conventions.

## Gaps

The arc exposes specs that don't exist yet. Each is currently scattered across other docs; pulling each into its own spec is a follow-up:

- **Entry primitives** — address normalization (`normalizeStreet`), access-point pairing rules (`requiresId` via `AccessPointTypeMeta`), tap shape, the MAINLINE/LATERAL access-point type lists. Currently in `src/lib/access-points/access-points.ts`, fragments of `entry-storage.md`, `address-utils.ts`. No top-level spec.
- **Submission lifecycle** — draft → submitted → locked → archived transitions, audit-trail edge cases, edit-after-lock, header-vs-entry conflict scopes. Currently spread across `entry-api-surface.md` (gates), `multi-device-editing.md` (polling), `platform/auth.md` (admin overrides).
- **Synthesis surface umbrella** — what a PM-facing page is *for*, vs the per-page specs. Optional; the per-page docs may suffice.

## Cross-cutting reads

A few specs span multiple stages and are worth referencing across boundaries:

- `entry/multi-device-editing.md` is filed under Lifecycle but informs Input UX (draft auto-save).
- `pipe-tree/status-diagnostics.md` is filed under Primitives but is the substrate for every Synthesis surface.
- `pipe-tree/result-code-semantics.md` is filed under Primitives; PM behavior on top of it is in `pm-review-process.md` (Synthesis).
