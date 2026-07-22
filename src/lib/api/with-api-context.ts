/**
 * The auth preamble every API route repeats — `getApiContext` → 401 if
 * absent → a ctx-level policy gate → 403 on deny → await the route params —
 * factored into one wrapper. The handler receives a clean
 * `{ request, ctx, params }`, with `ctx` already resolved (so
 * `currentContext(request)` is trivially available) and `params` already
 * awaited.
 *
 * Scope: this is the IDENTITY / ROLE gate (the part that's literally
 * identical across ~80 routes). Resource-level authorization that has to
 * load a row first — `canAccessSubmission` after fetching the submission —
 * stays in the handler, where the row is in scope. The factory built on top
 * (`makeEntryRoutes`) layers that on.
 */

import type { NextRequest } from "next/server";
import { getApiContext, type ApiContext } from "@/lib/auth/api-auth";
import { forbidden, unauthorized } from "@/lib/api-error";
import { canSubmit, isAdmin, isPmPlusRole } from "@/lib/auth/guards";

export interface RouteContext<P> {
  request: NextRequest;
  ctx: ApiContext;
  params: P;
}

export type RouteHandler<P> = (rc: RouteContext<P>) => Response | Promise<Response>;

/**
 * A ctx-level authorization gate: return a short-circuit `Response`
 * (e.g. `forbidden()`) to deny, or `null` to allow.
 */
export type ApiPolicy = (ctx: ApiContext) => Response | null;

export const policies = {
  /** Any authenticated caller — session or service token. */
  authenticated: (): null => null,
  /** Session callers only; service tokens get 403. */
  session: (ctx: ApiContext): Response | null => (ctx.source === "session" ? null : forbidden()),
  /**
   * Session PM+ only — the `accept` / `qc` / `verify` gate. Service tokens
   * cannot perform PM actions even if scoped (per docs/platform/auth.md).
   */
  pmOnly: (ctx: ApiContext): Response | null =>
    ctx.source === "session" && isPmPlusRole(ctx.role) ? null : forbidden(),
  /**
   * The write gate (`canSubmit`): editor+ session, or any service token.
   * Deliberately admits tokens, so routes using it advertise `bearer` in
   * OpenAPI (per the security convention).
   */
  canSubmit: (ctx: ApiContext): Response | null => (canSubmit(ctx) ? null : forbidden()),
  /** Session admin only (`isAdmin`). */
  admin: (ctx: ApiContext): Response | null => (isAdmin(ctx) ? null : forbidden()),
} as const;

/** The set of policy names — the identity of each route's role gate. */
export type PolicyName = keyof typeof policies;

// Reverse lookup policy fn → its name. Built once from the `policies` table
// above — a module-level const literal that's never reassigned.
const POLICY_NAMES = new Map<ApiPolicy, PolicyName>(
  (Object.entries(policies) as [PolicyName, ApiPolicy][]).map(([name, fn]) => [fn, name]),
);

/**
 * A route handler produced by `withApiContext`, tagged with `policyName` —
 * the gate it enforces. The authz test matrix reads this to assert each
 * route's role/source contract without a hand-maintained route→policy table
 * (the filesystem + this tag are the registry). Next ignores extra
 * properties on route handlers, so the tag is inert at runtime.
 */
export type WrappedRoute<P> = ((
  request: NextRequest,
  segment: { params: Promise<P> },
) => Promise<Response>) & { readonly policyName: PolicyName | null };

export function withApiContext<P = Record<string, never>>(
  policy: ApiPolicy,
  handler: RouteHandler<P>,
): WrappedRoute<P> {
  const wrapped = async (
    request: NextRequest,
    segment: { params: Promise<P> },
  ): Promise<Response> => {
    const ctx = await getApiContext(request);
    if (!ctx) return unauthorized();
    const denied = policy(ctx);
    if (denied) return denied;
    const params = await segment.params;
    return handler({ request, ctx, params });
  };
  return Object.assign(wrapped, { policyName: POLICY_NAMES.get(policy) ?? null });
}
