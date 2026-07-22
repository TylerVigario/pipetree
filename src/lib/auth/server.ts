/**
 * better-auth server config — the canonical orchestrator. Wires up the
 * Prisma adapter, the username/admin/haveIBeenPwned plugins, custom
 * password hashing (argon2id + pepper from `./password`), device-binding
 * cookies (from `./device-binding`), session cookie posture, and the
 * access-control rules that back the role system.
 *
 * Most concrete auth behavior in the app is configured here or in a
 * plugin's options below; the surrounding files in this directory are
 * helpers (api-auth, server-session, guards) consumed by route handlers
 * and server components.
 *
 * Specs:
 *   - docs/platform/auth.md (the auth spec — most sections of which
 *     describe behavior configured in this file)
 *   - docs/platform/auth.md § "Session strategy" + § "Mechanics"
 *     (cookie lifecycle, session refresh, sign-out side effects)
 *   - docs/platform/auth.md § "Role system" (access-control statements
 *     + role hierarchy)
 *   - docs/platform/auth.md § "Cookie posture" (HttpOnly / SameSite /
 *     Secure / __Secure- prefix split between dev and prod)
 *   - docs/platform/auth.md § "Password policy" (only the `minPasswordLength`
 *     floor + the hash/verify wiring to `./password` is here; the
 *     character-class rules run via `validatePassword` at change-password
 *     and user-create call sites, not as a better-auth hook)
 *   - docs/platform/auth.md § "Login rate limiting" (better-auth's
 *     built-in limiter configured here)
 */

import { betterAuth } from "better-auth";
import { UserRole } from "@/lib/enum-metadata";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { username, haveIBeenPwned, admin } from "better-auth/plugins";
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements, adminAc } from "better-auth/plugins/admin/access";
import prisma from "@/lib/db";
import { hashPassword, verifyPassword } from "./password";
import { SESSION_MAX_AGE_DAYS, SESSION_UPDATE_AGE_HOURS } from "./limits";
import {
  DEVICE_COOKIE_NAME,
  DEVICE_COOKIE_OPTIONS,
  generateDeviceId,
  hashDeviceId,
} from "./device-binding";

// Access control for the admin plugin. We keep the plugin's default
// statements (user + session actions) and define our three roles. The
// plugin's permission check only runs when auth.api.* is called with
// request headers; our server-side routes call it headerless so
// these role grants are mostly for TS-type widening — authorization
// is still enforced by isAdmin / isPmPlus guards upstream.
const ac = createAccessControl(defaultStatements);

const adminRole = adminAc; // full access, same as plugin default admin
const managerRole = ac.newRole({
  user: ["create", "list", "get", "update"],
  session: ["list", "revoke", "delete"],
});
const operatorRole = ac.newRole({
  user: [],
  session: [],
});

export const auth = betterAuth({
  database: prismaAdapter(prisma, {
    provider: "postgresql",
    transaction: true,
  }),
  emailAndPassword: {
    enabled: true,
    minPasswordLength: 12,
    // New-user auto-sign-in is off so admin-initiated user creation doesn't
    // accidentally clobber the admin's own session cookie on the response.
    // Programmatic calls from the seed don't need it either — we just want
    // the User + Account rows written.
    autoSignIn: false,
    password: {
      hash: async (password) => hashPassword(password),
      verify: async ({ password, hash }) => verifyPassword(password, hash),
    },
  },
  advanced: {
    database: {
      // "serial" tells better-auth our PKs are DB-generated Int auto-increments.
      // It flips the adapter's input transform to `Number(value)` before every
      // query and `String(value)` on output, so session.user.id is a numeric
      // string at the TS layer but Int at the Prisma call site.
      generateId: "serial",
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * SESSION_MAX_AGE_DAYS,
    updateAge: 60 * 60 * SESSION_UPDATE_AGE_HOURS,
    cookieCache: {
      enabled: true,
      maxAge: 60 * 5,
    },
    // Mirrors the `deviceFingerprint` column on the Session Prisma model.
    // `input: false` hides it from the public API — callers can't set it,
    // the session.create.before hook fills it from the device cookie.
    additionalFields: {
      deviceFingerprint: { type: "string", required: false, input: false },
    },
  },
  databaseHooks: {
    session: {
      create: {
        // Runs right before better-auth writes a new Session row. We
        // look for a `__Secure-device` cookie in the incoming request —
        // if present, its hash becomes the session's fingerprint; if
        // absent (fresh login on a new device), we mint a device ID,
        // set it on the response, and hash it. See device-binding.ts
        // for the full shape and docs/platform/auth.md for the threat
        // model.
        //
        // The context may be `null` when a session is created outside
        // a request (admin tooling, seed scripts). In that case there's
        // no cookie jar to read from and no response to set one on, so
        // we skip fingerprinting — the row is written with a null
        // `deviceFingerprint` and will be rejected by verification on
        // its first actual use, forcing the admin target to log in
        // themselves rather than inheriting a silent session.
        before: (session, ctx) => {
          if (!ctx) return Promise.resolve();
          const existing = ctx.getCookie(DEVICE_COOKIE_NAME);
          const deviceId = existing ?? generateDeviceId();
          if (!existing) {
            ctx.setCookie(DEVICE_COOKIE_NAME, deviceId, DEVICE_COOKIE_OPTIONS);
          }
          return Promise.resolve({
            data: {
              ...session,
              deviceFingerprint: hashDeviceId(deviceId),
            },
          });
        },
      },
    },
  },
  rateLimit: {
    // Better-auth's built-in rate limiter. Per-IP, memory-backed,
    // single-process only (move to Redis via `storage: "secondary-storage"`
    // if we ever run multiple Node processes). Applies to every
    // /api/auth/* route; per-path overrides tighten the login endpoint.
    //
    // Explicitly enabled in dev — better-auth defaults to production-only
    // which makes it impossible to verify the protection during
    // development. Our manual testing needs the limits active.
    enabled: true,
    storage: "memory",
    // Default window for routes with no customRule: 60 seconds / 100
    // requests per IP. Generous enough that legitimate clients don't
    // trip it, tight enough to catch runaway scripts.
    window: 60,
    max: 100,
    customRules: {
      // Login: 5 attempts per 15-minute window per IP. Matches the
      // original username-keyed rule from the pre-migration limiter
      // but keyed on IP, which is the better primary defense anyway
      // (per-username locking is a DoS vector — any attacker can lock
      // a known user out by spamming that username from many IPs).
      "/sign-in/username": { window: 900, max: 5 },
      // Generic email sign-in path (unused by our UI today but exposed
      // by better-auth's core) gets the same treatment.
      "/sign-in/email": { window: 900, max: 5 },
      // Password reset request: 5 per hour per IP. Prevents spamming
      // the reset email path to enumerate valid addresses.
      "/forget-password": { window: 3600, max: 5 },
    },
  },
  user: {
    // Domain fields layered on top of better-auth's core user schema
    // (id, email, emailVerified, name, image, createdAt, updatedAt) and
    // the username plugin's fields (username, displayUsername). These
    // are accepted by auth.api.signUpEmail / createUser / updateUser and
    // persisted via the Prisma adapter. Matches the columns in our
    // prisma/schema.prisma User model.
    additionalFields: {
      firstName: { type: "string", required: true, input: true },
      lastName: { type: "string", required: true, input: true },
      initials: { type: "string", required: true, input: true },
      truckId: { type: "number", required: false, input: true },
      notifyNewSubmissions: { type: "boolean", required: false, input: true },
      notifyReminders: { type: "boolean", required: false, input: true },
      active: { type: "boolean", required: false, input: true },
    },
  },
  plugins: [
    username({
      minUsernameLength: 3,
      maxUsernameLength: 30,
    }),
    haveIBeenPwned({
      customPasswordCompromisedMessage:
        "This password has appeared in a known data breach. Please choose a different password.",
    }),
    admin({
      // Our role names. The plugin uses these for its built-in permission
      // checks, but we don't pass headers to its API methods from our
      // server-side routes, so those checks are skipped in programmatic
      // calls and our own isAdmin guards remain authoritative. The roles
      // map + ac instance mostly serve as TS-type widening so call sites
      // can pass role values like UserRole.manager or UserRole.operator
      // without TS narrowing them to the plugin's default "admin" | "user"
      // union.
      ac,
      roles: {
        admin: adminRole,
        manager: managerRole,
        operator: operatorRole,
      },
      adminRoles: [UserRole.admin],
      defaultRole: UserRole.operator,
    }),
  ],
});

export type Auth = typeof auth;
