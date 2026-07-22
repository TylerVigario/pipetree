# Spec frontmatter

Every spec under `docs/**/*.md` carries a YAML frontmatter block at the very top declaring which source paths implement it. The frontmatter is the spec→code half of a bidirectional link; the code→spec half is the `Spec:` JSDoc header used across `src/app/api/submissions/`, `src/lib/auth/`, and `src/app/(dashboard)/submissions/[id]/entries/`.

The point is one-step navigation. Open the spec — see exactly which files realize it. Open a code file — see exactly which spec section it answers to. No grep guesswork either direction.

## Shape

YAML between triple-dash fences. First lines of the file, before the `# Title` heading:

```markdown
---
implementedBy:
  - src/lib/auth/
  - src/app/api/auth/[...all]/route.ts
stability: current
---

# Auth

...spec body starts here...
```

## Fields

| Field             | Required | Type                              | Description                                                                                              |
| ----------------- | -------- | --------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `implementedBy`   | yes      | `string[]`                        | Project-root-relative paths or globs that realize this spec. Empty list (`[]`) iff the spec is pure target-state with no implementation yet — pair with `stability: target`. |
| `stability`       | no       | `"current" \| "target" \| "mixed"` | Whether the spec reflects current code (`current`, default), aspirational target state (`target`), or a mix (`mixed`). |

That's the whole field set. New fields require a real query the codebase needs to answer, hit at least twice — don't speculatively add `audience`, `tags`, `lastUpdated`, `author`, `status`, etc.

## Path format

- POSIX forward-slash. Always project-root-relative.
- Trailing `/` means "this directory and every file beneath it" — covers future additions without spec churn. Prefer this when ≥3 files in a directory implement the spec.
- Explicit globs (`src/lib/auth/**/*.ts`) only when the directory's contents overlap multiple specs and selective inclusion is needed.
- Literal file paths when the set is small and stable.
- Next.js route groups in parentheses (`(dashboard)`) are written verbatim — they're real path segments.

## Reciprocity

Every path listed in `implementedBy` SHOULD contain a `Spec:` or `Specs:` JSDoc header naming this spec back. The pair forms the link:

```typescript
// src/lib/auth/server.ts
/**
 * ...
 * Specs:
 *   - docs/platform/auth.md § "Session strategy"
 *   - docs/platform/auth.md § "Role system"
 *   - ...
 */
```

```yaml
# docs/platform/auth.md
---
implementedBy:
  - src/lib/auth/
stability: current
---
```

Reverse-grep is the audit: `grep -rln "docs/platform/auth.md" src/` should return every file under each `implementedBy` path that's expected to carry a Spec header. CI does not enforce this — review does.

A `Spec:` header pointing at a spec without `implementedBy` listing the file is allowed but suspect (the spec doesn't think this file implements it). A path in `implementedBy` whose files have no `Spec:` header is the more common drift to catch — usually means the file was added after the spec was written.

## What NOT to include

- Version stamps, `lastUpdated`, changelogs — `git log <spec>.md` is authoritative.
- Status flags like `draft` / `review` / `approved` — specs are either authoritative or removed. The codebase doesn't run a draft-state workflow on its specs.
- Author names — Co-Authored-By in commits, not frontmatter.
- TODO / followups — the maintainer's backlog tracker per [`CLAUDE.md`](../../CLAUDE.md).
- Tags / categories — directory placement (`entry/`, `pipe-tree/`, `platform/`, `architecture/`, `conventions/`) already groups specs.
- `companions` / `seeAlso` lists — inline markdown links inside the spec body do this surgically (with a section anchor); a flat companions list at the top duplicates the work and rots faster.

## Renderer compatibility

`scripts/print-doc.ts` renders specs to PDF via typst (`docs/styles/template.typ`). The template extracts the title from the first non-frontmatter heading and passes the body to `cmarker` for CommonMark rendering — the YAML block between the leading `---` fences is stripped before typst sees it. Frontmatter is invisible in the rendered PDF.

The template change to support frontmatter ships alongside the first batch of frontmatter additions (the original plan: PR 4 = this spec, PR 5 = template patch + ~10 frontmatter additions on high-traffic specs).

## Stability semantics

- `current` (default) — the spec describes behavior the code currently implements. Drift between spec and code is a bug in one or the other and gets fixed.
- `target` — the spec describes aspirational behavior; some or all of `implementedBy` is in flight or not started. `mainline-completeness.md` is the canonical example today ("Mostly aspirational; PM review workflow not yet implemented").
- `mixed` — parts of the spec are implemented and parts aren't, and the spec body itself calls out which is which inline. Use sparingly; prefer splitting into two specs over labeling one as mixed.

`current` is the default and can be omitted. `target` and `mixed` should be loud — set them explicitly.

## Adding frontmatter to a spec

1. At the top of the file, before the `#` heading, add the fenced block.
2. List every directory or file that contains a `Spec:` pointer back to this spec. Use `grep -rln "<this spec's relative path>" src/` to enumerate.
3. Pick `stability` deliberately. Default `current` requires that the spec body matches the code today — if you're not sure, set `target` and follow up with a `current` flip when the implementation lands.
4. Run `npm run docs -- <slug>` to confirm the PDF renders cleanly (cover page picks up the right title, no stray `---` in the body).

## Out of scope

- Programmatic / CI validation of `implementedBy` paths. Review catches drift today; if drift becomes routine, revisit.
- Frontmatter on non-spec docs (`README.md`, `cli.md`, `deployment.md`, `testing.md`, `docs/print/**`). These aren't specs; they're operational/process docs. Skip frontmatter unless a real query for `implementedBy` emerges.
- Frontmatter on worked-example companion specs (`*-examples.md`). The companion already cites its parent spec in the first sentence; redundant frontmatter on both halves of the same pair is noise.
