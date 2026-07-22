/**
 * Validate the migration chain end-to-end against a fresh database.
 *
 * 1. Acquire a Postgres advisory lock on the admin connection so
 *    concurrent invocations serialize (waits, doesn't error).
 * 2. Drop + create the temp DB on the admin connection.
 * 3. `prisma migrate deploy` against it — applies every migration in
 *    `prisma/migrations/` in order. Catches broken SQL that tests
 *    don't see (tests use `db push` directly from `schema.prisma`;
 *    the migration files are never exercised in the test loop).
 * 4. `prisma db seed` — exercises the seed against the migrated shape.
 * 5. `prisma migrate diff --exit-code` — asserts the applied chain
 *    produces exactly `schema.prisma`. Catches drift between
 *    manually-written migration SQL and the schema file.
 * 6. Drop the temp DB regardless of outcome. The advisory lock
 *    releases automatically when the admin connection closes.
 *
 * Invocation:
 *   npm run check:migrations            # local
 *   (same script runs in CI from .github/workflows/ci.yml)
 *
 * Connection defaults match the test-suite convention so a single
 * Postgres instance serves both. The temp DB name is a fixed
 * `pipetree_migrate_check` (distinct from `pipetree_test` so concurrent
 * test runs and migration checks don't collide) — the cross-process
 * safety comes from the advisory lock, NOT a per-PID name. This
 * makes the DB name stable enough to enumerate in pg_hba.conf for
 * defense-in-depth role isolation on shared-cluster hosts.
 *
 * Two distinct DB targets used by this script:
 *   - The maintenance/admin DB (`postgres`) for the DROP/CREATE of
 *     the check DB and for holding the advisory lock. Always exists;
 *     never owned by pipetree_dev; the pg_hba allowlist for the
 *     `pipetree_dev` role must include `postgres` for the script
 *     to function.
 *   - The check DB (`pipetree_migrate_check`) for the migrate/seed/
 *     diff steps. Owned by pipetree_dev, dropped + recreated each
 *     run.
 */

import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { config as loadEnv } from "dotenv";
import { Client } from "pg";

// Load local env files in Next.js precedence order: .env.local wins
// over .env (later calls don't override already-set vars per dotenv's
// default). Lets host-specific DATABASE_URL overrides live in
// .env.local without editing the script.
for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) loadEnv({ path: file });
}

// Stable temp DB name. Cross-process concurrency safety lives in the
// pg_advisory_lock below, NOT in the DB name. Stable name lets the
// pg_hba `database` column enumerate exactly the DBs the dev role
// may connect to (defense-by-isolation, not defense-by-grant).
const DB_NAME = "pipetree_migrate_check";

// Postgres advisory lock id. Arbitrary 64-bit integer; only meaningful
// within this script's coordination. Chosen as a memorable date stamp
// (2026-05-26 in YYYYMMDD form) — no collision concern since this is
// the only lock id this script ever takes.
const ADVISORY_LOCK_ID = 20260526;

// Derive both URLs from DATABASE_URL by swapping the DB name in the
// path. Single source of truth — same role, same host, same creds,
// just different target DBs. The role must have CREATEDB.
function urlWithDbName(url: string, dbName: string): string {
  const u = new URL(url);
  u.pathname = `/${dbName}`;
  return u.toString();
}

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is required for check:migrations. Set it in .env.local " +
      "(must point at any database; the role must have CREATEDB so the " +
      "temp DB can be created and dropped each run).",
  );
}

const ADMIN_URL = urlWithDbName(DATABASE_URL, "postgres");
const CHECK_URL = urlWithDbName(DATABASE_URL, DB_NAME);

async function dropCheckDb(admin: Client): Promise<void> {
  await admin.query(
    `SELECT pg_terminate_backend(pid)
       FROM pg_stat_activity
      WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [DB_NAME],
  );
  await admin.query(`DROP DATABASE IF EXISTS "${DB_NAME}"`);
}

async function main(): Promise<void> {
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();

  try {
    // Serialize concurrent runs via a session-scoped advisory lock.
    // pg_advisory_lock blocks until the lock is held; on connection
    // close (normal exit OR process kill) Postgres auto-releases.
    // A second concurrent `check:migrations` waits here instead of
    // racing on DROP/CREATE/MIGRATE. Replaces the earlier per-PID
    // DB naming scheme — same safety property, stable DB name.
    await admin.query(`SELECT pg_advisory_lock($1)`, [ADVISORY_LOCK_ID]);

    await dropCheckDb(admin);
    await admin.query(`CREATE DATABASE "${DB_NAME}"`);

    const childEnv = { ...process.env, DATABASE_URL: CHECK_URL };

    try {
      execSync("npx prisma migrate deploy", { env: childEnv, stdio: "inherit" });
      execSync("npx prisma db seed", { env: childEnv, stdio: "inherit" });
      // --exit-code: 0 = no diff (chain matches schema.prisma exactly),
      // 2 = drift between migrations and schema.prisma.
      // Drift check: the temp DB has just had every migration applied,
      // so its introspected schema IS what the migration chain produces.
      // Diff against schema.prisma — empty = no drift. Using
      // --from-config-datasource (resolves to DATABASE_URL via
      // prisma.config.ts) instead of --from-migrations avoids Prisma's
      // shadow-DB requirement. childEnv sets DATABASE_URL = CHECK_URL,
      // so the config picks up the temp DB.
      execSync(
        "npx prisma migrate diff " +
          "--from-config-datasource " +
          "--to-schema prisma/schema.prisma " +
          "--exit-code",
        { env: childEnv, stdio: "inherit" },
      );
    } finally {
      await dropCheckDb(admin);
    }
  } finally {
    await admin.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
