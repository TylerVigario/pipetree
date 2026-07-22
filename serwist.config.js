// @ts-check
import { serwist } from "@serwist/next/config";
import pkg from "./package.json" with { type: "json" };

// Sentry config baked into the SW bundle at build time. A service
// worker has no `process` global at runtime, so these vars must be
// substituted by the bundler — `define` does a literal string
// replacement at parse time. The SW is bundled by `serwist build`,
// NOT by `next build`, so next.config.ts's `env:` inlining doesn't
// reach it — SENTRY_DSN needs its own define here. When the DSN is
// unset at build the inlined value is "" and the init is a no-op —
// sw.ts gates on a truthy value.
const sentryDefines = {
  "process.env.SENTRY_DSN": JSON.stringify(process.env.SENTRY_DSN ?? ""),
  "process.env.SENTRY_RELEASE": JSON.stringify(`pipetree@${pkg.version}`),
  "process.env.SENTRY_ENVIRONMENT": JSON.stringify(process.env.NODE_ENV ?? "development"),
};

export default serwist({
  swSrc: "src/app/sw.ts",
  swDest: "public/sw.js",
  // pdf.worker.min.mjs is large (~1MB) and only loaded on PDF view —
  // let it be runtime-cached on demand instead of precached on install.
  globIgnores: ["**/pdf.worker.min.mjs"],
  // Do NOT add `/~offline` to additionalPrecacheEntries. The static
  // src/app/~offline/page.tsx is already auto-precached by Next's
  // build with a content-based revision hash — adding it manually
  // with a git-HEAD revision produced two entries for the same URL
  // with different hashes, which Workbox rejects with
  // `add-to-cache-list-conflicting-entries` at SW evaluation time,
  // causing registration to fail entirely.
  esbuildOptions: { define: sentryDefines },
});
