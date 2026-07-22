import prisma from "@/lib/db";

// Storage path for submission files. Validated at server startup via
// `instrumentation.ts` → `validateRuntimeConfig()` (see
// src/lib/runtime-config.ts). This module just reads the env var so
// `next build` doesn't need a runtime value to load API routes.
export const STORAGE_PATH = process.env.STORAGE_PATH ?? "";

/**
 * Read the singleton Settings row. Defaults live at the DB layer via
 * @default on each column — the migration INSERTed id = 1 with those
 * defaults applied, and the seed re-creates the row if it ever goes
 * missing. Callers get a typed row back; nullable columns are real
 * `string | null`, not empty-string sentinels.
 *
 * This is the canonical reader for everything in Settings. Brand
 * consumers should go through src/lib/brand.ts's getBrand() instead,
 * which wraps this in unstable_cache + null/fallback translation +
 * chromeLogoSrc derivation.
 */
export async function getSettings() {
  return prisma.settings.findUniqueOrThrow({ where: { id: 1 } });
}

/**
 * Read one Settings field. Convenience helper for callers that only
 * need a single column; equivalent to `(await getSettings()).<key>`
 * but lets the call site stay terse.
 */
export async function getSetting<K extends keyof Awaited<ReturnType<typeof getSettings>>>(
  key: K,
): Promise<Awaited<ReturnType<typeof getSettings>>[K]> {
  const row = await getSettings();
  return row[key];
}

/**
 * Update brand fields on the singleton Settings row. Lives here (not
 * in src/lib/brand.ts) so CLI commands that write brand can `import
 * { setBrand } from "@/lib/settings"` without dragging next/cache or
 * next/server through the import graph into bin/pipetree.js. Without
 * this split, bundled Next's `next/dist/compiled/ua-parser-js/
 * ua-parser.js` trips Node 24's ERR_AMBIGUOUS_MODULE_SYNTAX (top-level
 * `__dirname` + top-level await) and the CLI bundle won't run.
 *
 * Next-side server actions can import setBrand from `@/lib/brand`
 * (which re-exports it) and additionally call invalidateBrandCache()
 * for immediate cache invalidation; CLI writes from `pipetree brand:
 * set` skip the invalidation and pick up the change via the 60s
 * unstable_cache revalidate window.
 *
 * Pass `undefined` to leave a field unchanged; pass `null` to clear
 * (appShortName, appOwner, logoFile). `appName` cannot be cleared.
 */
export async function setBrand(data: {
  appName?: string;
  appShortName?: string | null;
  appOwner?: string | null;
  logoFile?: string | null;
}): Promise<void> {
  await prisma.settings.update({ where: { id: 1 }, data });
}
