/**
 * Share-link domain helpers — public capability URLs granting
 * anonymous read-only access to one submission.
 *
 * Token discipline mirrors the invite flow (docs/platform/auth.md
 * § "Verification table"): 32 random bytes → 64 hex chars in the URL,
 * SHA-256 of the raw token in the DB. The raw token exists exactly
 * once, in the mint response; every later comparison is hash-to-hash.
 *
 * Lifecycle is revocation-first: a link lives until someone revokes
 * it. Expiry exists only when the minter explicitly chose one —
 * `expiresAt` is null otherwise (indefinite). From the outside,
 * revoked / expired / never-existed are indistinguishable (404) — no
 * enumeration surface.
 *
 * Spec: docs/platform/share-links.md
 */

import type { ShareLink } from "@generated/prisma/client";
import { generateRawToken, hashToken } from "@/lib/auth/invite-token";
import prisma from "@/lib/db";

/** Raw tokens are 32 bytes hex — same alphabet/length as invites. */
const RAW_TOKEN_RE = /^[0-9a-f]{64}$/;

/** Ceiling on an EXPLICIT expiry choice at mint. The default is no
 *  expiry at all (indefinite, revocation-first); this cap only bounds
 *  the optional time-boxed variant. Full contract: indefinite by
 *  default · explicit expiry selectable · explicit values ≤ 365 days. */
export const SHARE_LINK_MAX_EXPIRY_DAYS = 365;

/** Explicit-expiry instant for a mint, or null for the default
 *  indefinite lifetime (revocation is the lifecycle). Callers
 *  validate the ≤ SHARE_LINK_MAX_EXPIRY_DAYS cap at the contract
 *  layer (zod) before this runs. */
export function shareLinkExpiry(
  expiresInDays: number | null | undefined,
  now = new Date(),
): Date | null {
  if (expiresInDays == null) return null;
  return new Date(now.getTime() + expiresInDays * 24 * 60 * 60 * 1000);
}

export function mintShareToken(): { raw: string; tokenHash: string } {
  const raw = generateRawToken();
  return { raw, tokenHash: hashToken(raw) };
}

/** Path (relative — the UI absolutizes against window.location) the
 *  raw token is served under. */
export function shareLinkPath(raw: string): string {
  return `/share/${raw}`;
}

/** The row with the credential stripped — the ONLY ShareLink shape
 *  allowed to leave this module toward API responses or audit
 *  payloads. Neither the raw token nor its hash belongs in either. */
export type ShareLinkView = Omit<ShareLink, "tokenHash">;

export function toShareLinkView(row: ShareLink): ShareLinkView {
  const { tokenHash: _tokenHash, ...view } = row;
  return view;
}

/**
 * Resolve a raw URL token to its live ShareLink row. Returns null for
 * malformed, unknown, revoked, and expired tokens alike — callers
 * translate null to 404 so all four cases are externally identical.
 */
export async function resolveShareToken(raw: string): Promise<ShareLink | null> {
  if (!RAW_TOKEN_RE.test(raw)) return null;
  const link = await prisma.shareLink.findUnique({ where: { tokenHash: hashToken(raw) } });
  if (!link || link.revokedAt !== null) return null;
  if (link.expiresAt !== null && link.expiresAt <= new Date()) return null;
  return link;
}

/**
 * View bookkeeping — bump viewCount / lastViewedAt after a successful
 * public render. Best-effort: `updateMany` so a concurrently revoked,
 * expired, or deleted row is a true no-op, not a throw — the filter
 * mirrors `resolveShareToken`'s liveness predicate so bookkeeping
 * never moves on a link the public surface would refuse. (A view that
 * races a revocation by microseconds goes uncounted; that's the
 * conservative side of the trade.)
 */
export async function recordShareView(linkId: number): Promise<void> {
  await prisma.shareLink.updateMany({
    where: {
      id: linkId,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
    },
    data: { viewCount: { increment: 1 }, lastViewedAt: new Date() },
  });
}
