/**
 * Vitest globalSetup — runs once before all test files.
 *
 * Drops + recreates the dedicated test database, syncs the current
 * `schema.prisma` directly via `prisma db push`, applies custom DDL
 * (triggers + anything else that's migration-only — not represented
 * in schema.prisma so `db push` won't create it), and writes the
 * singleton `Settings` row. Closed dev-controlled sets are Postgres
 * enums, not lookup rows, so there's nothing else to seed up front.
 * Per-test transaction rollback (see `db.ts`) keeps mutations
 * isolated from each other.
 *
 * Why `db push` instead of `migrate deploy`: tests validate code-vs-schema
 * fidelity. Migration-vs-prod fidelity is a separate concern, validated
 * by restoring a prod backup and running `migrate deploy` against it.
 * Coupling the two means a branch in active dev (where migrations may not
 * yet be generated) can't run tests at all.
 *
 * Trade-off: `db push` skips custom SQL the migrations carry —
 * triggers, functions, GRANTs, anything that isn't expressed in the
 * Prisma schema language. `applyCustomDdl()` below covers that gap
 * by running each migration-only artifact post-push. The trigger SQL
 * is duplicated between the originating migration (which is
 * immutable, in history) and this helper (which is the source of
 * truth for the test DB) — drift would surface in PR review.
 *
 * Connection strings:
 *   ADMIN_URL — admin connection used to DROP/CREATE the test database.
 *               Derived from DATABASE_URL by swapping the DB name to
 *               `postgres`. Same role, different target DB — the role
 *               must have CREATEDB.
 *   TEST_URL  — connection string handed to Prisma during the run.
 *               Derived from DATABASE_URL the same way, targeting
 *               `pipetree_test`.
 *
 * Single source of truth is DATABASE_URL in `.env.local`. No
 * separate admin-URL knob — derivation keeps creds/host/port
 * consistent with whatever the operator authed as.
 */

import { execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { config as loadEnv } from "dotenv";
import { Client } from "pg";

// Vitest's globalSetup runs in a child Node process that doesn't
// inherit dotenv-loaded env from the parent. Mirror Next.js's
// precedence (.env.local > .env) so DATABASE_URL is visible the same
// way it is to `next dev` / `prisma migrate` / the dev seed scripts.
for (const file of [".env.local", ".env"]) {
  if (existsSync(file)) loadEnv({ path: file });
}

const TEST_DB_NAME = "pipetree_test";

function urlWithDbName(url: string, dbName: string): string {
  const u = new URL(url);
  u.pathname = `/${dbName}`;
  return u.toString();
}

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is required for the test setup. Set it in .env.local " +
      "(must point at any database; the role must have CREATEDB so the " +
      "test DB can be dropped and recreated each run).",
  );
}

const ADMIN_URL = urlWithDbName(DATABASE_URL, "postgres");
const TEST_URL = urlWithDbName(DATABASE_URL, TEST_DB_NAME);

export async function setup(): Promise<void> {
  const admin = new Client({ connectionString: ADMIN_URL });
  await admin.connect();

  // Force-disconnect any leftover sessions so DROP can proceed.
  await admin.query(
    `SELECT pg_terminate_backend(pid)
       FROM pg_stat_activity
      WHERE datname = $1 AND pid <> pg_backend_pid()`,
    [TEST_DB_NAME],
  );
  await admin.query(`DROP DATABASE IF EXISTS "${TEST_DB_NAME}"`);
  await admin.query(`CREATE DATABASE "${TEST_DB_NAME}"`);
  await admin.end();

  const childEnv = { ...process.env, DATABASE_URL: TEST_URL };

  execSync("npx prisma db push --accept-data-loss", {
    env: childEnv,
    stdio: "inherit",
  });
  await applyCustomDdl();
  execSync("npx prisma db seed", { env: childEnv, stdio: "inherit" });
}

/**
 * Apply DDL that lives in migration SQL but isn't expressed in
 * `schema.prisma` — triggers, functions, GRANTs, etc. — so the test
 * DB matches what production gets via `migrate deploy`.
 *
 * Each artifact below mirrors a snippet from a specific migration;
 * the comment cites the migration timestamp so a reader can trace
 * the source. Drift between the migration's copy and this helper's
 * copy would surface in PR review (both touched together).
 */
async function applyCustomDdl(): Promise<void> {
  const test = new Client({ connectionString: TEST_URL });
  await test.connect();
  try {
    // 20260524171346_create_event_table_foundation —
    // append-only trigger on Event. RAISEs on every UPDATE/DELETE so
    // the audit log is immutable at the DB layer.
    await test.query(`
      CREATE OR REPLACE FUNCTION prevent_event_mutation() RETURNS TRIGGER AS $$
      BEGIN
        RAISE EXCEPTION 'Event table is append-only — % not permitted', TG_OP
          USING ERRCODE = 'feature_not_supported';
      END;
      $$ LANGUAGE plpgsql;

      CREATE TRIGGER event_append_only
        BEFORE UPDATE OR DELETE ON "Event"
        FOR EACH ROW
        EXECUTE FUNCTION prevent_event_mutation();
    `);
  } finally {
    await test.end();
  }
}

export async function teardown(): Promise<void> {
  // Intentional no-op: leave pipetree_test in place after the run so
  // failures can be inspected with psql. The next run drops it.
}
