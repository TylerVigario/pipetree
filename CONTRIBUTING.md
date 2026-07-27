# Contributing to Pipetree

Thanks for the interest. A few things up front so we're on the same page:

- Pipetree is a small passion project driven by one maintainer's roadmap, scoped to a specific niche (crossbore CCTV pipe inspection). It is **provided as-is and not actively supported**: the issue tracker and discussions are turned off, and pull requests may sit unreviewed or go unaddressed. See [Status in README.md](README.md#status).
- The codebase is licensed under [AGPL-3.0-or-later](LICENSE). By submitting a contribution you agree to license that contribution under the same terms. No CLA, no copyright assignment — keep your copyright, contribute under AGPL.
- There is no separate team handle, no Slack, no Discord, no issue tracker. Pull requests are the only channel, and forking is the first-class path when you need a change and can't wait on review.

## Table of contents

- [Bugs and feature ideas](#bugs-and-feature-ideas)
- [Reporting a security issue](#reporting-a-security-issue)
- [Setting up a dev environment](#setting-up-a-dev-environment)
- [Branching](#branching)
- [Commits](#commits)
- [Pull requests](#pull-requests)
- [Code style](#code-style)
- [Testing](#testing)
- [Documentation](#documentation)
- [Specs vs code](#specs-vs-code)

## Bugs and feature ideas

There is no public issue tracker. If a bug matters to your deployment, the reliable path is to fix it in your fork; a pull request with a minimal reproduction and a clear description of expected-vs-actual behavior may be reviewed, but no response time is promised.

If the bug touches PM-side review semantics (Accept / Reject / Elect / Edit / topology / completeness), reference the relevant spec doc in [`docs/pipe-tree/`](docs/pipe-tree/) when describing expected behavior — that's the source of truth. The roadmap in [README.md](README.md#roadmap) is the current public direction for feature work.

## Reporting a security issue

**Don't open a public issue.** Use the private disclosure process described in [SECURITY.md](SECURITY.md).

## Setting up a dev environment

See [Quick start in README.md](README.md#quick-start) for the full sequence. Short version:

```bash
fnm use                          # Node 24 (or use your manager's equivalent of .nvmrc)
npm ci
cp .env.example .env  # .env is the supported path; see .env.example header for why
npx prisma migrate deploy
npm run db:seed
npm run db:seed:users
npm run dev                      # full prod-parity dev server
```

Prereqs: Node 24, Postgres 16+ on `localhost:5432`, a Google Maps API key (server + client both work from one key in dev).

## Branching

Nobody commits directly to `main` — not contributors, not the maintainer, not the release workflow. The `main-protection` ruleset rejects direct pushes server-side, so the version bump for a release travels as an ordinary pull request too (see [Versioning + tagging in docs/deployment.md](docs/deployment.md#versioning--tagging)). Always branch first.

Branch names match the regex `^(feat|fix|refactor|perf|ci|build|docs|test|chore|revert)/[a-z0-9]+(-[a-z0-9]+)*$`. The type prefix matches the [commit type](#commits) of the work you're doing. Examples:

- `feat/operator-hit-lists`
- `fix/election-newest-wins-tie-break`
- `refactor/pipe-tree-helpers-extraction`
- `chore/ci-actionlint`
- `docs/address-detail-page-spec`

The `pre-push` hook enforces this format and rejects pushes to non-conforming branch names.

`main` is linear-only. Pull rebases (`pull.rebase=true` + `rebase.autoStash=true` set globally is recommended). No merge commits on `main`. No force-push on `main`.

Those aren't conventions you're trusted to remember — they're enforced. The ruleset requires a pull request, requires the three status checks below to pass, requires linear history, and blocks force-pushes and branch deletion, with no bypass actors. Its JSON is committed at [`.github/rulesets/main-protection.json`](.github/rulesets/main-protection.json), because per-repo rulesets vanish silently when a repository is recreated or forked; if you're hardening a fork, apply that file.

## Commits

We use [Conventional Commits](https://www.conventionalcommits.org/) with the Angular type set:

| Type | Meaning | Bumps version? |
|---|---|---|
| `feat` | A user-facing feature | Minor |
| `fix` | A bug fix | Patch |
| `revert` | Reverts a prior commit | Patch |
| `refactor` | Code change that's neither feat nor fix | No |
| `perf` | A performance improvement | No |
| `ci` | CI configuration | No |
| `build` | Build system / packaging | No |
| `docs` | Documentation | No |
| `test` | Tests only | No |
| `chore` | Anything else | No |

**The type encodes release impact, not change-nature.** A perf improvement that fixes a user-visible bug is `fix`. A refactor that ships a new capability is `feat`. Pick the type that describes what reaches the user.

Scopes are optional but encouraged. Common scopes: `editor`, `pipe-tree`, `auth`, `ci`, `packaging`, `deps`, `seed`, a docs filename, etc.

Examples:

```text
feat(editor): add interactive map modal for address verification
fix(pipe-tree): newest-wins tie-break broken on identical createdAt
refactor(addresses): collapse foundationsConnected + fullyTraced into AddressStatus
chore(ci): split monolithic gate into six parallel jobs
docs(pipe-tree): rewrite mainline-completeness.md after chain refactor
```

`pre-commit` runs lint-staged on touched files. `commit-msg` runs commitlint against your message. `pre-push` runs `typecheck` and `test:unit`. None are bypassable for routine work — if a hook fails, fix the underlying issue rather than reaching for `--no-verify`.

Once a commit lands in `main` (via PR squash-merge) and a release has been cut from it, **don't amend, rebase-rewrite, or force-push it**. Released SHAs are referenced by the deploy contract and the changelog. Before a release tag, amending on a feature branch is fine.

## Pull requests

1. **Branch off `main`** and push your branch.
2. **Open a PR.** The PR title MUST be a valid Conventional Commit (same format as commit messages above). The merge strategy is squash-merge, and the PR title becomes the squashed commit message on `main`. A non-conforming PR title permanently pollutes the history and breaks the release pipeline.
3. **Fill out the PR template.** A summary that explains *why*, a brief description of the change, and a test plan checklist.
4. **CI runs automatically** on push and on PR open. The gate is three required checks: `quality` (lint, format, typecheck, lockfile + migration + env checks, tests), `build` (production build), and `Validate PR title`. All three must pass before merge, and the branch must be up to date with `main`. CodeQL also runs, but it reports to the Security tab rather than gating the merge — a security finding wants a human read, not an automatic block.
5. **Address review feedback.** Push additional commits to the branch — don't force-push during review unless explicitly resolving a request to rewrite history. The squash-merge will clean up the intermediate commits.
6. **One concern per PR.** If a PR is doing two things, split it.

Stacked PRs (a PR whose base is another open PR) are fragile on GitHub without specialized tooling — when the dependency lands, the auto-rebase can break the dependent PR. Prefer landing dependencies first, then opening dependents off `main`.

If a PR is closed (merged or not), don't reopen it by force-pushing — GitHub disallows that. Open a new PR if the work needs to continue.

## Code style

Formatting and linting are automated. The pre-commit hook runs both on staged files.

- **Prettier** — 100-column lines, double quotes, trailing commas, semicolons. `npm run format:fix` runs it across the repo.
- **ESLint** — flat config with type-aware rules. `npm run lint:fix` runs both ESLint (JS/TS) and markdownlint (Markdown).
- **TypeScript** — strict mode, no implicit `any`. Path aliases: `@/*` → `src/*`, `@generated/*` → `generated/*` (Prisma client output).
- **No `eslint-disable` shortcuts.** If the linter is complaining, refactor properly. Disables become tech debt that masks real issues.

## Testing

Tests live in `tests/` (top-level) and are organized into two Vitest projects:

- **`unit`** — fast, pure-function and component tests. No database, no network. Runs on every pre-push and in CI.
- **`integration`** — hits a real Postgres database. Mock databases are forbidden: a mocked test that passes but masks a broken migration is worse than no test at all.

Commands:

```bash
npm test                        # both projects
npm run test:unit               # unit only (what pre-push runs)
npm run test:integration        # integration only
npm run test:watch              # vitest watch
npm run test:ui                 # vitest UI on a browser
```

We do not have a hard "every PR must add tests" rule — solo-dev velocity matters, and the spec docs serve as the regression strategy for a lot of the surface. But: if your PR fixes a bug that could be expressed as a unit test, please add one. If your PR touches the pipe-tree query layer, please add an integration test that exercises the new path against a real database.

## Documentation

Specs live in [`docs/`](docs/). They are the source of truth for behavior — not just developer onboarding aids. The [docs index](docs/README.md) walks them in lifecycle order.

If your PR changes behavior that a spec describes, **update the spec in the same PR**. Code that contradicts a `docs/*.md` spec is a bug regardless of which side is "right" — the spec might need to be updated, or the code might. Either way, they should be in sync when the PR lands. Discovered drift (stale field names, paths, wire shapes) gets fixed inline; we don't ship "TODO: spec drift, fix later" commits.

The README is the project's front door for new readers. It gestures; the specs define. Keep the README's content honest, succinct, and pointing into the specs for depth.

## Specs vs code

A few principles for working in this codebase:

- **Schema is the contract.** Non-null at the DB means non-null everywhere — no defensive shape adapters for shapes that no longer exist after a migration.
- **Spec-first when changing rules.** If you're proposing a behavior change to election, completeness, or PM review, write the spec edit first and discuss it before the code commits to it.
- **Don't generalize from a single occurrence.** Three similar lines is better than a premature abstraction. Extract only after multiple real consumers have hit the same shape.
- **Read [`CLAUDE.md`](CLAUDE.md) before making architectural decisions.** It's notes the maintainer has accumulated for AI-assisted development, but it doubles as a guardrails document for any contributor.

Thanks for reading.
