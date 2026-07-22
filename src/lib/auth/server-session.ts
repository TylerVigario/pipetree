/**
 * Server-component auth helpers — `getSessionUser` (nullable) and
 * `requireSessionUser` (redirects to login on miss) for use from Next.js
 * server components. Reads the better-auth session from request headers,
 * enforces device binding, and joins the User row so callers get role,
 * truck, initials, and notification prefs in one shot.
 *
 * Specs:
 *   - docs/platform/auth.md § "Session strategy" + § "Mechanics" (cookie
 *     read + better-auth session validation)
 *   - docs/platform/auth.md § "Device binding" (the per-request fingerprint
 *     check this helper invokes)
 */

import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/server";
import { checkDeviceBinding } from "@/lib/auth/device-binding";
import prisma from "@/lib/db";

export type SessionUser = NonNullable<Awaited<ReturnType<typeof getSessionUser>>>;

/**
 * Server-component auth helper. Reads the better-auth session from the
 * incoming request headers and loads the full User row so callers get
 * `role`, `truck`, `initials`, and notification prefs in one shot.
 * Returns null if there's no valid session or the user is inactive.
 * Does NOT redirect — use `requireSessionUser` for that.
 *
 * The per-request Prisma lookup is intentional: better-auth's session.user
 * only carries the fields better-auth manages, and we need our own
 * domain fields (truck join, initials, etc.) alongside the standard
 * auth fields for UI rendering.
 */
export async function getSessionUser() {
  const h = await headers();
  const session = await auth.api.getSession({ headers: h });
  if (!session?.user) return null;

  // Device binding — same check the proxy runs. In practice the proxy
  // catches mismatches before server components are reached, but server
  // components invoked outside the proxy path (e.g. during prerender,
  // or from a tool call that bypasses middleware) still need to refuse
  // a session whose cookie doesn't match its fingerprint.
  const fingerprint = (session.session as { deviceFingerprint?: string | null }).deviceFingerprint;
  if (!checkDeviceBinding(fingerprint, h.get("cookie"))) {
    await prisma.session.delete({ where: { token: session.session.token } }).catch(() => {});
    return null;
  }

  const userId = Number(session.user.id);
  if (!Number.isFinite(userId)) return null;

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      truck: true,
    },
  });

  if (!user || !user.active) return null;

  return user;
}

/**
 * Server-component auth helper that redirects to /login when there's no
 * valid session. Use in page.tsx files at the top of the render function
 * to enforce authentication; the return type is narrowed to NonNullable.
 */
export async function requireSessionUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  return user;
}
