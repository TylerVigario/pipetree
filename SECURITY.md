# Security Policy

## Reporting a vulnerability

**Please do not open a public GitHub issue for security vulnerabilities.** Public disclosure before a fix is available gives attackers a window against deployments that haven't pulled the patch.

Use one of these private channels:

- **Preferred: [GitHub Security Advisory](https://github.com/Vigario-Technology-Solutions/pipetree/security/advisories/new)** — opens a private collaboration space between you and the maintainer. Supports private patch development and coordinated disclosure with a CVE if applicable.
- **Fallback: email `admin@tylervigario.com`** with subject prefix `[pipetree security]`. If you need PGP, ask in your first message and a key will be exchanged.

If you can, include:

- A description of the issue and the impact (what an attacker can do).
- Steps to reproduce, including any HTTP requests, sample payloads, or screenshots.
- The pipetree version (commit SHA or release tag).
- Your assessment of severity, if you have one.

## What counts as a security issue

In rough priority order:

- **Authentication or authorization bypass** — accessing data or actions without a valid session or service token; performing PM actions (Accept, Reject, Elect, Edit) as a non-PM role; performing admin actions as a non-admin.
- **Cross-user or cross-project data leakage** — reading another user's drafts, another project's entries, or another truck's submissions through any API path.
- **Service token escalation** — getting a service token to perform PM actions (it should be locked out even if its role would allow it).
- **File upload exploitation** — server-side code execution, path traversal, or other compromise via HEIC, JPEG, PDF, or video upload paths.
- **Persistent or reflected XSS** — script execution via any user-entered field that the operator or PM views.
- **SQL injection** — even though Prisma is the only DB access path, novel patterns or raw SQL helpers warrant scrutiny.
- **CSRF on state-changing endpoints** — better-auth handles the common case; report any endpoints that don't go through `getApiContext`.
- **Sensitive data leakage** — credentials, service tokens, or PII in logs, error responses, or git history.

The following are **not** security issues for the purposes of this policy:

- Bugs in the correctness model (election, completeness, etc.) that don't enable privilege escalation or data access. File those as regular issues.
- UX confusion or specification drift.
- Denial of service from arbitrarily large uploads or queries — known operational concerns to harden over time, not vulnerabilities.
- Self-XSS or attacks requiring an already-compromised account.

## What to expect

Pipetree is maintained by one person. Best-effort response:

| Severity | Acknowledgment | Fix target |
|---|---|---|
| Critical (auth bypass, data leakage) | Within 72 hours | Within 7 days |
| High (privilege escalation, XSS) | Within 7 days | Within 30 days |
| Medium / Low | Within 14 days | Best-effort, no commitment |

These are targets, not guarantees. If a report needs longer because the fix is architectural, you'll hear about it during the coordination.

Coordinated disclosure is the default. Once a fix is shipped, a public advisory will be posted to the repository's [Security tab](https://github.com/Vigario-Technology-Solutions/pipetree/security/advisories) with credit to the reporter (unless you ask to remain anonymous). For CVE-worthy issues a CVE will be requested through GitHub's process.

## Supported versions

Only the latest released version on `main` is supported. Older release tags do not receive backported security fixes. Self-hosters are expected to track `main` via the dnf repo and accept upgrades through the standard deploy contract.

The codebase is small enough that "latest only" is the honest and sustainable policy. If you need a longer support window for a self-hosted deployment, the AGPL gives you the rights to fork and maintain — and to publish those backports back to the community.

## Scope

In scope:

- The `Vigario-Technology-Solutions/pipetree` repository at the latest commit on `main`.
- The deploy contract documented in [`docs/deployment.md`](docs/deployment.md).

Out of scope:

- The companion prod-side repo [`tylervigario/server-admin`](https://github.com/tylervigario/server-admin) is a separate project with its own (private) security posture.
- Third-party dependencies — please report those upstream. If a vulnerability in a dependency materially affects pipetree, a coordination report here is welcome.
- Any deployment you don't operate. We can't fix vulnerabilities in someone else's host.

## Thanks

The maintainer appreciates the time security researchers put into making open-source software safer. Good-faith reports under this policy will not result in legal action.
