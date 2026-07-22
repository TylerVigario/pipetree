/**
 * Dev user + truck seed.
 *
 * Thin wrapper around `ensureDevPersonas` for callers who want just
 * the fixture personas (admin / manager / operator + Truck 1 / Truck 2)
 * and nothing else. The same helper is called from every scenario seed
 * (riverdale, spec-coverage, ...) so each scenario is self-contained;
 * running this script directly is the "personas only" shortcut.
 *
 * Idempotent — every entity is upserted by its natural key.
 *
 * Run with:
 *   npm run db:seed:users
 */

import dotenv from "dotenv";
// .env.local > .env, mirroring Next.js's env precedence so a
// dev-only DATABASE_URL in the gitignored .env.local is visible
// here (Prisma + the seed scripts share the same env conventions).
dotenv.config({ path: [".env.local", ".env"] });

const { PrismaClient } = await import("../../generated/prisma/client.js");
const { PrismaPg } = await import("@prisma/adapter-pg");
const { ensureDevPersonas } = await import("./personas.js");

const connectionString =
  process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/pipetree";
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

async function main() {
  console.log("🌱 Upserting users + trucks...");
  await ensureDevPersonas(prisma);
  console.log('✅ Users + trucks ready. (admin / manager / operator — password: "password")');
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
