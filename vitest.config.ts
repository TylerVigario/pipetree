import { existsSync, readFileSync } from "node:fs";
import { parse as parseEnv } from "dotenv";
import { defineConfig } from "vitest/config";

// Read .env.local > .env into a LOCAL map — don't mutate process.env.
// The unit project is documented as env-clean (no DATABASE_URL,
// no prisma client). Pushing values into process.env at config time
// would leak them into the unit run and erode that guarantee. We
// only need DATABASE_URL to derive the integration project's env
// block below, so a local map is enough.
//
// Precedence mirrors Next.js (.env.local wins) — same value
// resolution the seed scripts + Prisma config use.
function loadLocalEnv(): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const file of [".env", ".env.local"]) {
    if (!existsSync(file)) continue;
    const parsed = parseEnv(readFileSync(file));
    for (const [k, v] of Object.entries(parsed)) merged[k] = v;
  }
  // process.env still wins so explicit operator overrides (CI,
  // `DATABASE_URL=… npm test`) beat the on-disk values.
  return { ...merged, ...(process.env as Record<string, string>) };
}
const localEnv = loadLocalEnv();

// Derive the test DB URL from DATABASE_URL by swapping the DB name.
// Single source of truth — same role, host, port, creds; only the
// target DB differs (pipetree_test for integration). If DATABASE_URL
// isn't set, fall through to undefined and let the integration
// project's globalSetup raise the actual error with context.
function testDbUrl(): string | undefined {
  const base = localEnv.DATABASE_URL;
  if (!base) return undefined;
  const u = new URL(base);
  u.pathname = "/pipetree_test";
  return u.toString();
}
const TEST_DATABASE_URL = testDbUrl();

// Auth env for integration tests that exercise a real sign-in (loginAs in
// tests/helpers/auth.ts). The auth modules read these at import / hash
// time — password.ts THROWS without AUTH_PASSWORD_PEPPER, and better-auth
// reads its secret + URL from process.env.
//
// These are deliberately FIXED, fake constants, NOT sourced from .env and
// NOT CI secrets. A test only needs the values present and stable within
// the run: loginAs hashes then verifies a password, and signs then reads a
// cookie, all in this process — the actual value never escapes and never
// matters to correctness. Fixed constants make the rig self-contained
// (CI, a fresh clone, a container all behave identically, nothing to
// provision) and keep the real prod pepper / cookie-signing secret out of
// CI entirely, where they'd be an exposure for zero benefit.
const AUTH_ENV: Record<string, string> = {
  AUTH_PASSWORD_PEPPER: "test-pepper-not-a-secret",
  BETTER_AUTH_SECRET: "test-better-auth-secret-not-a-secret-0123456789abcdef",
  BETTER_AUTH_URL: "http://localhost:3000",
};

// Two-project layout — pure tests that run anywhere on one side,
// DB-touching tests that need a live Postgres on the other.
//
//   tests/unit/        — pure logic. No globalSetup, no DATABASE_URL,
//                        no prisma client. Runs on any host (pre-
//                        commit gate, fresh CI runner, container).
//   tests/integration/ — uses the per-test transaction-rollback rig
//                        in tests/helpers/db.ts, which connects to
//                        pipetree_test on the local Postgres. The
//                        existing globalSetup drops + recreates the
//                        DB and pushes the schema before tests run.
//                        Pre-commit doesn't run these; CI runs both.
//
// Package scripts (see package.json):
//   npm test                 — both projects (CI default)
//   npm run test:unit        — unit project only (pre-commit gate)
//   npm run test:integration — integration project only

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    alias: {
      // Tests run in a node env, not a Next.js client/server context,
      // so the `server-only` runtime guard would throw. Alias it to
      // an empty stub.
      "server-only": new URL("./tests/helpers/server-only-stub.ts", import.meta.url).pathname,
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          include: ["tests/unit/**/*.test.ts"],
          exclude: ["node_modules", ".next", "generated"],
        },
      },
      {
        // Real-component (React Testing Library) tests for the client
        // layer. No DB, no globalSetup — renders React into a happy-dom
        // document. Separated from `unit` only by environment + setup;
        // runs in `npm test` (CI) alongside the others.
        extends: true,
        test: {
          name: "dom",
          include: ["tests/dom/**/*.test.tsx"],
          exclude: ["node_modules", ".next", "generated"],
          environment: "happy-dom",
          setupFiles: ["./tests/dom/setup.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: ["tests/integration/**/*.test.ts"],
          exclude: ["tests/e2e/**", "node_modules", ".next", "generated"],
          globalSetup: ["./tests/helpers/setup.ts"],
          setupFiles: ["./tests/helpers/suppress-pg-warning.ts"],
          env: {
            ...AUTH_ENV,
            ...(TEST_DATABASE_URL ? { DATABASE_URL: TEST_DATABASE_URL } : {}),
          },
          testTimeout: 15000,
          hookTimeout: 30000,
        },
      },
    ],
  },
});
