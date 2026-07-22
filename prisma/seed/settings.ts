import { prisma } from "./index.js";

/**
 * Ensure the singleton Settings row exists. The migration that
 * created the table already INSERTs id = 1, so on a freshly
 * migrated DB this is a no-op. On databases where the row was
 * deleted manually (operator psql session, test fixture wipe, etc.)
 * the create branch re-seeds it with column-level defaults.
 *
 * Existing operator-set values are preserved on re-runs — we never
 * UPDATE this row from the seed.
 *
 * Uses SELECT-then-conditional-create (not upsert) so the create
 * branch fires column-level defaults from the schema. The
 * PK-sequence-drift motivation that drove this pattern across the
 * old seed family doesn't apply here — `Settings.id` is
 * `Int @id` with no autoincrement — but this is now the only
 * seed file left, so the consistency argument is moot too.
 */
export async function seedSettings() {
  const existing = await prisma.settings.findUnique({ where: { id: 1 } });
  if (existing) return;
  await prisma.settings.create({ data: { id: 1 } });
}
