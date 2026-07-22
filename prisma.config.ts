import * as path from "node:path";
import { defineConfig } from "prisma/config";
import { config as loadEnv } from "dotenv";

// Prisma CLI defaults to reading only `.env`. Next.js conventions
// prefer `.env.local` for host-specific overrides (gitignored), with
// `.env` as the committed shared default. Mirror Next's precedence
// here so `prisma migrate` / `prisma db seed` see DATABASE_URL the
// same way `next dev` does. Without this, the dev DB URL set in
// .env.local is invisible to prisma and the fallback URL below
// silently routes migrations at a misconfigured target.
loadEnv({ path: [".env.local", ".env"] });

export default defineConfig({
  schema: path.join(__dirname, "prisma", "schema.prisma"),
  datasource: {
    url: process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/pipetree",
    // shadowDatabaseUrl is opt-in for `prisma migrate dev` only (the
    // schema-authoring command — validates the migration chain in
    // isolation). Unset on prod (prod uses `migrate deploy`, never
    // `migrate dev`). When set, points at a stable DB name
    // (pipetree_prisma_shadow) so the pg_hba allowlist
    // can enumerate it — Prisma's default per-invocation
    // `prisma_migrate_shadow_db_<uuid>` can't be in a finite
    // allowlist by definition.
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
  migrations: {
    seed: "npx tsx prisma/seed/index.ts",
  },
});
