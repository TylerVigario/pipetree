/**
 * Invite / verification token helpers.
 *
 * All single-use tokens for the auth layer (invite, password reset,
 * email change) share the `Verification` table that better-auth
 * already provisions. Each kind gets its own identifier prefix so
 * one row can't be accepted against the wrong flow — an invite
 * token is useless against the reset endpoint and vice versa.
 *
 * Storage shape per row:
 *   - identifier: `{KIND}:{userId}`  e.g. "invite:12"
 *   - value:      sha256(token) as hex
 *   - expiresAt:  absolute deadline (token lifespan varies by kind)
 *
 * The raw token is never written to the DB — it's handed off to
 * the email delivery path exactly once at creation time, and
 * validated later by hashing the incoming URL parameter and
 * comparing against `value`.
 *
 * Specs:
 *   - docs/platform/auth.md § "User onboarding" (invite flow + token
 *     lifespan)
 *   - docs/platform/auth.md § "Password reset" (reset-token issuance
 *     + reuse-protection model)
 *   - docs/platform/auth.md § "Verification table" (the shared row
 *     shape this file produces and consumes)
 */

import { hash, randomBytes } from "node:crypto";

export type TokenKind = "invite" | "reset" | "email-change";

/** Token lifespan, in seconds, per kind. */
const TOKEN_TTL_SECONDS: Record<TokenKind, number> = {
  invite: 60 * 60 * 72, // 72 hours
  reset: 60 * 60, // 1 hour
  "email-change": 60 * 60 * 24, // 24 hours
};

/** 32 bytes → 64 hex chars. High enough entropy that guessing is not a concern. */
const TOKEN_BYTES = 32;

export function generateRawToken(): string {
  return randomBytes(TOKEN_BYTES).toString("hex");
}

export function hashToken(raw: string): string {
  return hash("sha256", raw, "hex");
}

export function buildIdentifier(kind: TokenKind, userId: number): string {
  return `${kind}:${userId}`;
}

/**
 * Parse a stored identifier back into `{ kind, userId }`. Used by
 * the accept endpoints to know which User row a token belongs to
 * without requiring the raw token itself to carry that info.
 */
export function parseIdentifier(identifier: string): { kind: TokenKind; userId: number } | null {
  const colon = identifier.indexOf(":");
  if (colon < 0) return null;
  const kind = identifier.slice(0, colon);
  const userIdStr = identifier.slice(colon + 1);
  if (kind !== "invite" && kind !== "reset" && kind !== "email-change") return null;
  const userId = Number(userIdStr);
  if (!Number.isFinite(userId)) return null;
  return { kind, userId };
}

export function tokenExpiry(kind: TokenKind): Date {
  return new Date(Date.now() + TOKEN_TTL_SECONDS[kind] * 1000);
}
