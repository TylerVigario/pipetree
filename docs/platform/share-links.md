# Share links

Public, read-only access to one submission via a capability URL — the
app's only anonymous surface besides the invite/reset token pages.

## Model

A `ShareLink` row is a **capability**: possession of the URL is the
authorization. There is no recipient identity, no login, no cookie.

- **Token discipline** mirrors the Verification-table flows
  ([auth.md](auth.md) § "Verification table"): 32 random bytes → 64 hex
  chars in the URL path (`/share/{token}`), SHA-256 of the raw token in
  `ShareLink.tokenHash`. The raw token exists exactly once — in the
  mint response — and is never stored, logged by the app, or echoed
  again. Share links deliberately do NOT reuse the Verification table:
  they are multi-use, revocable, and carry view bookkeeping, none of
  which fits its single-use consume-on-accept shape.
- **Lifecycle** is revocation-first and **indefinite by default**:
  `expiresAt` is null unless the minter explicitly chose an expiry
  (`expiresInDays`, capped at 365 days). Revocation (`revokedAt`) is
  immediate and idempotent. From the outside, malformed, unknown,
  revoked, and expired tokens are indistinguishable — all 404.
- **Target shape**: `targetType` is single-valued (`submission`) today;
  `project` joins it when project-level sharing lands.

## Who can mint / list / revoke

Session callers who pass `canAccessSubmission` — the submission's
owner, its collaborators, and PM+. Operators share their own work; the
audit trail is the verify that licenses the trust (the same model as
the project location-edit concession). Service tokens are excluded
outright (`policies.session`) — machines don't publish links.

## What the outsider sees

**The log as submitted.** Every entry the operator recorded — including
`questionable` / `unsuccessful` results, which are the truthful record —
plus entry photos and submission-scope attachments (Map / JSA /
Documents), operator name, truck, work date, notes.

**Never:** the internal review layer (qcStatus, PM actions, audit
trail), drafts (pre-finalize workspace), edit affordances, or anything
about other submissions/projects. The view is **live** — it reflects
current state on each load; submission locking already provides
finality for closed work.

## Surfaces

| Surface | Auth | Notes |
| --- | --- | --- |
| `POST /api/submissions/{id}/share-links` | session + canAccessSubmission | 201 `{ path, link }`; audited `share_link_created` |
| `GET /api/submissions/{id}/share-links` | session + canAccessSubmission | Sanitized rows only |
| `DELETE /api/share-links/{id}` | session + canAccessSubmission | Idempotent revoke; audited `share_link_revoked` |
| `/share/{token}` (page) | capability token | noindex, no-referrer, per-IP rate limit, bumps `viewCount`/`lastViewedAt` |
| `GET /api/share/{token}/attachments/{id}` | capability token | Bytes for EXACTLY the submission's attachments; cross-submission and draft-scoped ids are 404; per-IP rate limit |

Byte serving (variant discipline, path containment, headers) is shared
with the session route via `serveAttachmentBytes`
([file-storage.md](file-storage.md) § "Serving").

## Posture

- **No enumeration**: 64 hex chars of entropy; hashed lookup; uniform
  404s. Rate limits are belt-and-suspenders, not the defense.
- **No leakage**: the share page sets `noindex` and
  `Referrer-Policy: no-referrer`; capability URLs in Apache access logs
  are the operator's own infrastructure (same posture as invite URLs).
- **Audit**: mint and revoke land on the submission's event timeline
  (`share_link_created` / `share_link_revoked`) with sanitized payloads
  — the credential never enters the audit stream. Views are bookkept on
  the row (`viewCount`, `lastViewedAt`), not audited per-view.
