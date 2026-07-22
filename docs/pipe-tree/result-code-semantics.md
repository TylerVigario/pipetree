---
implementedBy:
  - src/lib/enum-metadata.ts
  - src/lib/infrastructure/pipe-tree/helpers.ts
stability: current
---

# Result Code Semantics Per Scope

Target-state spec for what `success`, `questionable`, and
`unsuccessful` mean on each entry type, and how the two-axis
**topology vs completeness** rule applies them.

The **operator-only** view lives here (`resultCode` alone). The
PM-override layer (`qcStatus`) collapses operator code + PM
override into the **effective state** that topology and
completeness actually consume — see
[`pm-review-process.md`](pm-review-process.md) "PM determination —
the override layer" for the full 11-row qcStatus × resultCode
matrix. **That doc is canonical for effective state**; this doc
covers the underlying operator codes and their meanings.

## Rules

1. **Entries carrying `resultCode`:** mainline / lateral / branch
   inspections, jetting completions, cleaning entries. Everything
   else (requests, installs, customer access, notes) has no result
   code.
2. **One column, two label vocabularies.** The DB is a single
   `resultCode` enum column (`ResultCode`) with three values. The
   UI renders inspection entries as _Success / Questionable /
   Unsuccessful_ and jetting / cleaning entries as _Clean / Maybe /
   Needs more_. Rendering picks the label set from `entryType`. On the
   action side that label describes the operator's read on their WORK
   ATTEMPT (did they reach the intended point / feel they got it), NOT
   the pipe's efficacy — whether the line is actually clear is the
   follow-up inspection's call.
3. **Topology axis (uniform across all scopes):** `success` and
   `questionable` contribute to topology; `unsuccessful` and
   QC-rejected do not.
4. **Completeness axis (address-side, strict):** only `success`
   confirms the `to` endpoint for the foundation-connection and
   full-trace checks. A PM-Accepted questionable counts (Accept
   flips it to success). Questionable by itself does not.
5. **Completeness axis (mainline-side):** see
   [`mainline-completeness.md`](mainline-completeness.md). In
   summary: every chain-participating entry must resolve to success,
   and every unsuccessful entry must be re-inspected, re-elected, or
   rejected.
6. **Jetting requests auto-resolve when matching jetting work is
   logged**, regardless of the attempt-result. The request is "go jet
   this" — it's resolved once a jetting resolution for the same
   location lands (the work was performed). The resolution's
   `resultCode` is the operator's read on the run, not a gate; whether
   the line is truly clear is confirmed by a follow-up inspection
   (supersession by a later successful inspection). So a `Needs more`
   jetting still resolves the request — it just signals another pass /
   re-inspection is expected.
7. **Cleanout requests auto-resolve on any matching
   `cleanout_install` entry.** Installs are binary; no result code.

## Which entry types carry a result code

| Entry type                                          | `resultCode`   | UI label set | Notes                                         |
| --------------------------------------------------- | -------------- | ------------ | --------------------------------------------- |
| `mainline_inspection`                               | Yes            | Inspection   | success / questionable / unsuccessful         |
| `lateral_inspection`                                | Yes            | Inspection   | success / questionable / unsuccessful         |
| `branch_inspection`                                 | Yes            | Inspection   | success / questionable / unsuccessful         |
| `mainline_jetting` / `lateral_jetting` / `branch_jetting` | Yes      | Action       | rendered as clean / maybe / needs more (operator's read on the attempt) |
| `lateral_cleaning` / `branch_cleaning`              | Yes            | Action       | rendered as clean / maybe / needs more (operator's read on the attempt) |
| `lateral_cleanout_install` / `branch_cleanout_install` | No          | —            | Binary — either installed or not              |
| `customer_access`                                   | No             | —            | Tracked via attempts + outcomes               |
| `mainline_jetting_request` / `lateral_jetting_request` / `branch_jetting_request` | No | —    | Request, no outcome                           |
| `lateral_cleanout_request` / `branch_cleanout_request` | No          | —            | Request, no outcome                           |
| `traffic_control_request`                           | No             | —            | Request, no outcome                           |
| `repair_request`                                    | No             | —            | Request, no outcome                           |
| `note` / `address_note`                             | No             | —            | Free text                                     |

Inspection labels live in `ResultCodeLabel` and action labels live
in `ActionResultLabel`, both in
[`src/lib/enum-metadata.ts`](../src/lib/enum-metadata.ts). Both
maps key off the same `ResultCode` enum values
(`ResultCode.success` / `.questionable` / `.unsuccessful`).

## Topology vs completeness — the two axes

Topology and completeness use the same result code field but apply
different rules. This table is the canonical definition; other
specs link here instead of restating it.

| Result code    | Topology | Completeness (strict)   |
| -------------- | -------- | ----------------------- |
| `success`      | Yes      | Yes                     |
| `questionable` | Yes      | No (PM Accept required) |
| `unsuccessful` | **No**   | No                      |
| QC-rejected    | No       | No                      |

**Topology** = "does this claim populate the derived pipe tree /
chain graph?" Permissive. Any completed run (success or
questionable) is accepted.

**Completeness** = "does this claim satisfy the address-side
foundation and full-trace checks, or the mainline tuple?" Strict.
Only success counts; PM Accept is the only path from questionable
to counted.

The axes are independent. A lateral can show up in the pipe tree
with a questionable flag (topology yes) while the building it
serves stays incomplete (completeness no) until a PM Accept flips
the result to success.

## Per-scope meanings

### Inspection — mainline

- **success** — camera traversed the full run, video is usable for
  client delivery, distance readings reliable, taps correctly
  positioned.
- **questionable** — camera completed the run but the operator
  flagged quality concerns: debris obscuring the video, brief
  signal loss, cable counter drift, uncertainty about tap
  identification. Contributes topology; completeness waits on PM
  review.
- **unsuccessful** — camera could not complete the run. Stuck,
  blocked, signal lost permanently, pulled back for safety. The
  target MH may have been visible from the surface, but the pipe
  between the endpoints was not traced. Contributes neither
  topology nor completeness.

### Inspection — lateral

- **success** — camera traced `from` to `to`. The `to` endpoint is
  confirmed reached.
- **questionable** — camera reached `to` but with quality concerns
  (partial blockage squeezed past, root intrusion observed,
  uncertainty about whether `to` is a real F or a lookalike
  fitting). Contributes topology (the lateral exists at this
  address, from/to claim stands) but does NOT confirm `to` for
  address-side completeness until PM Accept.
- **unsuccessful** — camera did not reach `to`. Got stuck or
  pulled back. The lateral does not appear in the derived pipe
  tree from this entry; the entry exists only as a PM review item
  (jetting request, cleanout request, re-inspect).

### Inspection — branch

Same as lateral with `B` as the source instead of `M`. The `to`
endpoint semantics (F for a building, CAP for a sealed terminal)
mirror the lateral case exactly.

### Action — jetting completion

The jetting result is the operator's read on **the run they just made**,
not a verdict on the pipe. They can't honestly call the line fixed at
jetting time — that's what the follow-up inspection is for. So the three
values describe the attempt:

- **success → "Clean"** — reached the intended point and the run felt
  good; the operator is confident in the work.
- **questionable → "Maybe"** — got through but isn't sure (didn't
  clearly reach the point, debris shifted-not-removed, conditions they
  want eyes on). A reasonable attempt, an honest shrug.
- **unsuccessful → "Needs more"** — **effort was given but completion
  couldn't be achieved** (couldn't reach the point, debris wouldn't
  move, obstruction beyond the jetter). It is NOT "didn't try" — it's
  "tried, fell short, here's why." Calls for further cleaning / another
  pass.

**Both "Maybe" and "Needs more" require a note** stating the reason —
the form makes the notes field required on a non-`Clean` result, exactly
like a non-pass inspection. That reason is what the follow-up crew /
re-inspection reads to know what's left.

All three resolve the jetting request (the work was performed) — the
label + note set expectations for the follow-up. None assert the pipe is
clear; only a subsequent successful inspection does.

### Action — cleaning

Parallel to jetting — same "operator's read on the attempt, not the
pipe's efficacy" framing:

- **Clean** — reached the point and cleared what they came for, run felt
  good.
- **Maybe** — got through but unsure (grease softened not fully broken,
  roots trimmed that could regrow, partial clearing of a longer stretch).
- **Needs more** — the cleaning made no appreciable difference; another
  pass or escalation expected.

## Future extensions

Not urgent, noted for reference:

- **Additional result codes** — `partial` (reached part-way) and
  `not_applicable` could expand the enum. Three values cover real
  cases today.
- **Scope-specific sub-enums** — splitting `ResultCode` into
  mainline / lateral / branch variants if per-scope semantics drift
  further. Not needed while this doc keeps them aligned.
- **Jetting method granularity** — e.g.
  `cleared_on_first_pass` / `cleared_with_cutter` for client
  reporting. Belongs on a separate column, not a new result code
  value.

## Out of scope

- How result codes are entered (operator form concern)
- How result codes are displayed (rendering concern — see label
  tables cited above)
- Per-entry attachment requirements (orthogonal — see `EntryAttachmentRequirements` in [`../../src/lib/enum-metadata.ts`](../../src/lib/enum-metadata.ts) and [`../platform/attachments.md`](../platform/attachments.md))
- QC status (separate axis — see [`pm-review-process.md`](pm-review-process.md))
