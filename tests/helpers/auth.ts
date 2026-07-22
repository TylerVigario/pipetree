/**
 * Real session minting for in-process API handler tests.
 *
 * `getApiContext` reads auth entirely from the request it's handed
 * (`auth.api.getSession({ headers })` + the `authorization` / `cookie`
 * headers), never from `next/headers`. That means an API route handler
 * can be called directly with a `NextRequest` carrying a real signed
 * session cookie — no running server, no mocked auth. `loginAs` produces
 * that cookie.
 *
 * The session it mints is genuine: a fresh user + credential account, a
 * real `auth.api.signInUsername` exchange, the better-auth-signed session
 * cookie, AND the `device` cookie its binding check requires. The only
 * thing skipped vs a browser is the HTTP hop and Next's routing shell.
 *
 * Memoized per role (per worker process): the suite signs in at most once
 * per role, which keeps it well under better-auth's per-IP login rate
 * limit and keeps setup cheap. Tests that care about a specific actor
 * should assert on the entities they create, not on session identity —
 * the memoized user is stable, so actor assertions still hold.
 */

import { randomUUID } from "node:crypto";
import prisma from "@/lib/db";
import { auth } from "@/lib/auth/server";
import { hashPassword } from "@/lib/auth/password";
import { DEVICE_COOKIE_NAME, generateDeviceId } from "@/lib/auth/device-binding";

export type TestRole = "admin" | "manager" | "operator";

export interface TestSession {
  userId: number;
  username: string;
  /** Drop straight into a request's `cookie` header. */
  cookie: string;
}

// Arbitrary; only needs to round-trip hashPassword → verifyPassword with
// the same runtime pepper, which it does (same module, same process).
const PASSWORD = "correct-horse-battery-staple-9!";

const cache = new Map<TestRole, Promise<TestSession>>();

export function loginAs(role: TestRole): Promise<TestSession> {
  let pending = cache.get(role);
  if (!pending) {
    pending = createSession(role);
    cache.set(role, pending);
  }
  return pending;
}

async function createSession(role: TestRole): Promise<TestSession> {
  // randomUUID's first block is 8 hex chars (no hyphen). Keep the username
  // alphanumeric — the better-auth username plugin rejects hyphens.
  const tag = randomUUID().slice(0, 8);
  const username = `test${role}${tag}`;

  const user = await prisma.user.create({
    data: {
      username,
      email: `${username}@test.local`,
      firstName: "Test",
      lastName: role,
      name: `Test ${role}`,
      // initials is @unique — derive from the per-user tag, not a constant.
      initials: tag.toUpperCase(),
      role,
      emailVerified: true,
    },
  });
  await prisma.account.create({
    data: {
      userId: user.id,
      accountId: String(user.id),
      providerId: "credential",
      password: await hashPassword(PASSWORD),
    },
  });

  // A `device` cookie must be present at sign-in: the session.create.before
  // hook hashes it into the session's deviceFingerprint, and without a
  // stored fingerprint getApiContext's binding check rejects (and deletes)
  // the session. We mint one here and forward it on every request the
  // session is used for. The per-call x-forwarded-for keeps the per-IP
  // login limiter from coupling distinct logins.
  const deviceId = generateDeviceId();
  const res = await auth.api.signInUsername({
    body: { username, password: PASSWORD },
    headers: new Headers({
      cookie: `${DEVICE_COOKIE_NAME}=${deviceId}`,
      "x-forwarded-for": `10.0.0.${(user.id % 254) + 1}`,
    }),
    asResponse: true,
  });
  if (!res.ok) {
    throw new Error(
      `loginAs(${role}): sign-in failed with HTTP ${res.status}: ${await res.text()}`,
    );
  }

  const pairs = res.headers
    .getSetCookie()
    .map((c) => c.split(";", 1)[0].trim())
    .filter(Boolean);
  pairs.push(`${DEVICE_COOKIE_NAME}=${deviceId}`);

  return { userId: user.id, username, cookie: pairs.join("; ") };
}
