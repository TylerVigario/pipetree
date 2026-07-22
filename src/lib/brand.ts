/**
 * Per-deployment branding — domain wrapper on top of the typed
 * singleton Settings row. Adds:
 *
 *   1. unstable_cache (tag: "brand", revalidate: 60s) so chrome
 *      renders don't hit Postgres per request.
 *   2. `await connection()` for the request-context read path —
 *      every getBrand() consumer is automatically dynamic, no
 *      per-route `export const dynamic = "force-dynamic"` needed.
 *      This is the canonical fix for the prerender-baked-build-time
 *      branding bug (see "Pre-history" in docs/platform/branding.md).
 *   3. chromeLogoSrc derivation — null logoFile → bundled fallback.
 *
 * Storage lives in src/lib/settings.ts's typed Settings row
 * (`appName`, `appShortName`, `appOwner`, `logoFile` columns). No
 * empty-string sentinel — the columns are nullable at the DB layer
 * and consumers see real `string | null`.
 *
 * Why DB-backed instead of env-backed: env-based branding (the
 * pre-v2.85 contract — APP_NAME / APP_OWNER / BRANDING_DIR in
 * /etc/sysconfig/pipetree) couldn't survive Next.js's build-time
 * prerender of the chrome routes. /login, /manifest.webmanifest etc.
 * are SSG-prerendered with `runtime-config.ts` consts evaluated at
 * build time — the build runner has no branding env set, build-time
 * fallbacks get baked into static HTML, runtime env changes never
 * reach them. DB reads are request-time by construction.
 */

import { revalidateTag, unstable_cache } from "next/cache";
import { connection } from "next/server";
import { getSettings } from "@/lib/settings";

export interface Brand {
  appName: string;
  /** Falls back to appName at read time when null in the DB. */
  appShortName: string;
  /** Null when unset — chrome omits the subtitle DOM. */
  appOwner: string | null;
  /** Null when no operator logo — chrome shows the bundled icon-192 fallback. */
  logoFile: string | null;
  /** URL the chrome <Image> renders. /api/branding/logo when logoFile set; bundled fallback otherwise. */
  chromeLogoSrc: string;
}

// Bundled chrome-logo fallback. Lives at public/branding/icon-192.png;
// Next serves it as /branding/icon-192.png automatically (no route
// handler needed, /public is the static root).
const FALLBACK_LOGO_SRC = "/branding/icon-192.png";

/** Subset of the Settings columns brand cares about. */
interface BrandColumns {
  appName: string;
  appShortName: string | null;
  appOwner: string | null;
  logoFile: string | null;
}

/**
 * Translate a Settings row into a Brand value object. Pure — no DB,
 * no cache, no Next primitives. Exported for unit-testing the
 * null-fallback semantics (appShortName falls back to appName,
 * chromeLogoSrc routes to the bundled icon when logoFile is null).
 */
export function rowToBrand(row: BrandColumns): Brand {
  return {
    appName: row.appName,
    appShortName: row.appShortName ?? row.appName,
    appOwner: row.appOwner,
    logoFile: row.logoFile,
    chromeLogoSrc: row.logoFile ? "/api/branding/logo" : FALLBACK_LOGO_SRC,
  };
}

// 60s revalidate window is the floor: admin UI writes also call
// revalidateTag("brand") for immediate feedback; the TTL covers the
// CLI write path (`pipetree brand:set` from an operator shell can't
// reach Next's revalidate primitives, so brand changes from there
// land within 60s without requiring a service restart).
const _readBrand = unstable_cache(
  async (): Promise<Brand> => {
    const row = await getSettings();
    return rowToBrand(row);
  },
  ["brand"],
  { tags: ["brand"], revalidate: 60 },
);

/**
 * Read the current brand. Opts the caller out of static prerender so
 * the value can change with admin writes.
 *
 * Use from Next request contexts (server components, route handlers,
 * server actions). For non-request paths (CLI subcommands, email
 * rendering invoked from a timer-driven CLI), use `readBrand()` —
 * `await connection()` throws outside a request.
 */
export async function getBrand(): Promise<Brand> {
  await connection();
  return _readBrand();
}

/**
 * Same brand data, no prerender opt-out. For code paths that run
 * outside a Next request context — `pipetree notifications:dispatch`
 * rendering emails, CLI report generation, anywhere
 * `await connection()` would throw "outside of a request".
 *
 * Still goes through unstable_cache so repeated reads inside one
 * call chain are cheap. In CLI processes the cache is per-invocation
 * (each `pipetree <cmd>` is a fresh Node process), which is fine.
 */
export async function readBrand(): Promise<Brand> {
  return _readBrand();
}

// setBrand lives in @/lib/settings — a Next-free module — so CLI
// commands that write brand fields don't drag next/cache and
// next/server through the import graph into bin/pipetree.js. Next-
// side server actions import it from here for ergonomics, but the
// brand-cache invalidation step (Next-only primitive) stays as
// invalidateBrandCache() below.
export { setBrand } from "@/lib/settings";

/**
 * Invalidate the brand cache. Call after `setBrand()` from inside a
 * server action or route handler (the only contexts where
 * `revalidateTag` is callable). CLI writes skip this and pick up
 * the change via the 60s revalidate window.
 */
export function invalidateBrandCache(): void {
  // `{ expire: 0 }` matches the codebase's pattern for tag
  // invalidation: drop the cached entry immediately, no grace
  // window. Next 16 dropped the single-arg signature in favour of
  // a required CacheLifeConfig profile.
  revalidateTag("brand", { expire: 0 });
}
