/**
 * Build the prod-runnable seed bundle.
 *
 * Outputs:
 *   bin/seed.js  — single-file ESM bundle of prisma/seed/index.ts
 *
 * Why bundle: `prisma db seed` (per prisma.config.ts) shells out
 * to `npx tsx prisma/seed/index.ts`. The spec's `npm prune
 * --omit=dev` step strips tsx; `prisma db seed` would then fail
 * with "tsx not found". Pre-compiling the seed lets prod invoke
 * it via plain `node bin/seed.js` — survives the prune step.
 *
 * Externals match build-cli.ts (see its header docstring for the
 * two-classes rationale): native + WASM deps that can't be inlined,
 * plus big pure-JS deps already shipped in node_modules.
 */
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, readFile } from "node:fs/promises";

const outdir = "bin";
const outfile = `${outdir}/seed.js`;

await mkdir(outdir, { recursive: true });

// See build-cli.ts — same rationale: inline SENTRY_RELEASE at
// build time so events from the seed runtime carry the right
// release tag even when prod's env file doesn't define it.
const { version } = JSON.parse(await readFile("./package.json", "utf-8")) as { version: string };
const sentryRelease = `pipetree@${version}`;

await build({
  entryPoints: ["prisma/seed/index.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  outfile,
  external: ["sharp", "@prisma/*", "prisma", "@node-rs/argon2", "libheif-js", "@sentry/*", "zod"],
  define: {
    "process.env.SENTRY_RELEASE": JSON.stringify(sentryRelease),
    "process.env.SENTRY_DSN": JSON.stringify(process.env.SENTRY_DSN ?? ""),
  },
  banner: {
    js: [
      `import { createRequire } from "module";`,
      `const require = createRequire(import.meta.url);`,
    ].join("\n"),
  },
  logLevel: "info",
});

await chmod(outfile, 0o755);

// --check smoke: invoke the bundle with `--check`. The seed
// entry point exits 0 after module-level imports + init finish;
// any ERR_MODULE_NOT_FOUND or bundling regression surfaces as a
// non-zero exit and fails the build. Catches the same failure
// class that bit v2.77.0 / v2.77.1 (the seed's transitive Sentry
// auto-instrumentations) at build time instead of deploy time.
const probe = spawnSync(process.execPath, [outfile, "--check"], {
  stdio: "inherit",
  // Strip env vars that would trigger live behavior (DB connect,
  // Sentry init network round-trip). The check exits before any
  // of these are touched; clearing them is belt-and-suspenders.
  env: { ...process.env, DATABASE_URL: "", SENTRY_DSN: "" },
});
if (probe.status !== 0) {
  console.error(`[build-seed] --check failed (exit ${probe.status})`);
  process.exit(1);
}
