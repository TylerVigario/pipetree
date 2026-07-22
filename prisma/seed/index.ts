/**
 * Prisma seed entry point.
 *
 * Seeds all lookup/reference tables. Gets the database schema
 * populated with the data the app needs to function. Does NOT
 * create users — use `npm run create-user` for that.
 *
 * Run via:
 *   npx prisma db seed
 *   npm run db:seed
 */

import dotenv from "dotenv";
// Mirror Next.js's env precedence so `prisma db seed` reads the same
// DATABASE_URL as `next dev`. Without `.env.local` in the path, dev
// machines whose dev DB lives in `.env.local` (per the gitignored
// per-host pattern) silently see no DATABASE_URL here and the seed
// routes at the prisma.config.ts fallback URL — which is for a
// freshly-created Postgres setup that doesn't exist on this host.
dotenv.config({ path: [".env.local", ".env"] });

import * as Sentry from "@sentry/node";
import { PrismaClient } from "../../generated/prisma/client.js";
import { PrismaPg } from "@prisma/adapter-pg";
import { SERVER_SENTRY_DSN, SENTRY_ENABLED, SENTRY_RELEASE } from "../../src/lib/sentry-config.js";

// Sentry init for the seed runtime. Runs as part of prod's
// preStartCommands via systemd, outside Next's instrumentation
// path. Without this, schema/lookup-data seed failures land in
// the journal but never surface in Sentry — and a broken seed
// breaks every operator at startup. Same DSN/release as the rest
// of prod so the issue ties to the version that ran it.
if (SENTRY_ENABLED && SERVER_SENTRY_DSN) {
  Sentry.init({
    dsn: SERVER_SENTRY_DSN,
    release: SENTRY_RELEASE,
  });
}

const connectionString =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/pipetree";
export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

import { seedSettings } from "./settings.js";

async function main() {
  // Schema canary — closed-set lookups are Postgres enums and the
  // attachment policy tables collapsed into code-side maps, so
  // the seed only writes the Settings singleton now. `findFirst` with
  // a `select: { id: true }` shape is a cheap "does the table exist"
  // probe — no full-table scan as Submission grows, no row payload
  // serialized. A null result is the empty-DB case (still valid); the
  // Prisma error path catches schema-not-applied.
  try {
    await prisma.submission.findFirst({ select: { id: true } });
  } catch {
    console.error("❌ Schema not applied yet. Run `prisma migrate deploy` before seeding.");
    process.exit(1);
  }

  console.log("🌱 Seeding...");

  await seedSettings();
  console.log("  ✓ Settings (singleton)");

  console.log("\n✅ Seed complete.");
}

// Build-time smoke test. The build script runs `node bin/seed.js --check`
// after esbuild + NFT to confirm the bundled imports resolved cleanly
// AND module-level init (dotenv, Sentry, Prisma client construction,
// sub-module imports) completed without throwing. By the time this
// line runs, every static `import` in this file (and every transitive
// import) has resolved successfully — that's exactly the class of
// failure that broke v2.77.0 / v2.77.1 (ERR_MODULE_NOT_FOUND from
// missing @prisma/instrumentation in the standalone tar). Exits
// before main() so we don't try to talk to a database that doesn't
// exist in CI.
if (process.argv.includes("--check")) {
  console.log("seed bundle: imports + init OK");
  process.exit(0);
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    // Capture before flushing + exiting. Without flush(2000) the
    // process exits before the envelope upload completes and the
    // event is lost — particularly relevant under preStartCommands
    // where systemd hard-kills on non-zero exit.
    if (SENTRY_ENABLED && SERVER_SENTRY_DSN) {
      Sentry.captureException(e);
      await Sentry.flush(2000);
    }
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
