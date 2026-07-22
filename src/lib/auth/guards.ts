/**
 * Authorization guards for API routes — the session-only PM-action
 * predicates (`isAdmin`, `isPmPlus`, which enforce service-token
 * lockout via their `source === "session"` check), the operator-or-token
 * write-surface guard (`canSubmit`, which explicitly admits service
 * tokens for the ingest path), and `canAccessOwn(ctx, ownerId)` which
 * folds in the "admin sees everything, others see their own" rule.
 *
 * Role predicates check session role only. Service tokens are NOT
 * included in isAdmin/isPmPlus — PM-level actions are session-only.
 * Service tokens pass through canSubmit only, the ingest surface
 * they're designed for.
 *
 * Specs:
 *   - docs/platform/auth.md § "Role system" (4-role hierarchy + capability
 *     matrix)
 *   - docs/platform/auth.md § "Service tokens" (PM-action lockout rule
 *     this file implements)
 *   - docs/platform/auth.md § "Admin access" (admin = full access,
 *     including own row — `canAccessOwn` honors this)
 */

import type { ApiContext } from "@/lib/auth/api-auth";
import { UserRole } from "@/lib/enum-metadata";

// ============================================================================
// Role-set predicates — take a role string and narrow to the matched
// UserRole values
// ============================================================================
//
// Page-level callsites have `user.role` in scope, not an `ApiContext`.
// These predicates are the single source of truth for "what roles
// count as PM+" / "operator" / etc. — server-side guards below
// (isAdmin, isPmPlus, canSubmit) delegate to them so the role-set
// definition lives in exactly one place.
//
// Param typed as `string` rather than `UserRole` for ergonomics —
// some callsites carry the role through better-auth which surfaces
// it as a plain string. The return is a TypeScript type predicate
// (`role is UserRole.X | ...`), so a caller with `role: string` gets
// useful narrowing inside the truthy branch.

// Prisma generates UserRole as a const object (not a TS `enum`), so
// `UserRole.admin` as a TYPE doesn't resolve — `typeof UserRole.admin`
// is the equivalent literal-string type (`"admin"`). Same shape as
// `(typeof UserRole)[keyof typeof UserRole]` which produces the full
// union; we use the narrower per-key form for the type-predicate
// return values below.

export function isAdminRole(role: string): role is typeof UserRole.admin {
  return role === UserRole.admin;
}

export function isPmPlusRole(
  role: string,
): role is typeof UserRole.admin | typeof UserRole.manager {
  return role === UserRole.admin || role === UserRole.manager;
}

export function isOperatorRole(role: string): role is typeof UserRole.operator {
  return role === UserRole.operator;
}

/** Editor role — anyone who can create/edit submissions (admin,
 *  manager, operator). Used for the submission-form access surface. */
export function isEditorRole(
  role: string,
): role is typeof UserRole.admin | typeof UserRole.manager | typeof UserRole.operator {
  return role === UserRole.admin || role === UserRole.manager || role === UserRole.operator;
}

// ============================================================================
// Server-side ApiContext guards — enforce service-token lockout via
// `source === "session"` AND delegate to the role predicates above
// ============================================================================

export function isAdmin(ctx: ApiContext): boolean {
  return ctx.source === "session" && isAdminRole(ctx.role);
}

export function isPmPlus(ctx: ApiContext): boolean {
  return ctx.source === "session" && isPmPlusRole(ctx.role);
}

/** Anyone who can create/edit submissions — includes service tokens. */
export function canSubmit(ctx: ApiContext): boolean {
  return ctx.source === "service_token" || (ctx.source === "session" && isEditorRole(ctx.role));
}

export function canAccessOwn(ctx: ApiContext, ownerId: number): boolean {
  if (isPmPlus(ctx)) return true;
  return ctx.source === "session" && ctx.userId === ownerId;
}

/** Multi-operator submission access. Admits owner, any registered
 *  collaborator, or PM+ (admin/manager). Wraps `canAccessOwn`'s logic
 *  plus the collaborator path.
 *
 *  Callers query the submission with collaborators included:
 *
 *    prisma.submission.findUnique({
 *      where: { id },
 *      select: { userId: true, collaborators: { select: { userId: true } } },
 *    });
 *
 *  Sub-resource routes (entries/drafts/attachments) that look up via
 *  the entry use the same shape under `entry.submission`.
 *
 *  Service tokens are admitted iff their resolved-operator userId
 *  matches owner OR collaborator (set via `getApiContext` →
 *  `ctx.userId` for the resolved operator). Tokens that can't resolve
 *  an operator (no operatorInitials supplied) have null userId and
 *  fall through to false. */
export function canAccessSubmission(
  ctx: ApiContext,
  submission: { userId: number; collaborators: { userId: number }[] },
): boolean {
  if (isPmPlus(ctx)) return true;
  if (ctx.userId == null) return false;
  if (ctx.userId === submission.userId) return true;
  return submission.collaborators.some((c) => c.userId === ctx.userId);
}

/** SQL-side equivalent of `canAccessSubmission` for list endpoints.
 *  Returns a Prisma `where` clause that scopes a Submission query to
 *  rows the caller can access.
 *
 *  - PM+: empty filter (sees everything).
 *  - Session/service-token with a resolved userId: OR of owner-match
 *    + collaborator-membership.
 *  - No identity at all: a contradiction filter that returns zero
 *    rows (defense-in-depth; the call-site should already have
 *    rejected unauthenticated requests via `unauthorized()`). */
export function submissionAccessFilter(ctx: ApiContext): {
  OR?: Array<{ userId: number } | { collaborators: { some: { userId: number } } }>;
  id?: number;
} {
  if (isPmPlus(ctx)) return {};
  if (ctx.userId == null) {
    // Impossible-match filter — Submission.id is autoincrement
    // positive int; -1 never exists.
    return { id: -1 };
  }
  return {
    OR: [{ userId: ctx.userId }, { collaborators: { some: { userId: ctx.userId } } }],
  };
}

// Error response helpers (unauthorized, forbidden) moved to @/lib/api-error.
