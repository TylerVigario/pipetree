/**
 * Build the prod CLI bundle + emit its companion manifest.
 *
 * Outputs:
 *   bin/pipetree.js           — single-file ESM bundle of src/cli/index.ts
 *   bin/cli-manifest.json     — { binary, subcommands } used by the
 *                               operational CLI shim and any tooling
 *                               that wants a declarative subcommand list
 *
 * Externals fall into two classes:
 *   - Native + WASM deps (sharp, prisma stack, argon2, libheif) —
 *     can't be inlined; resolved at runtime against the artifact's
 *     node_modules/.
 *   - Large pure-JS deps already in `dependencies` (@sentry/*, zod) —
 *     could inline, but at ~2.5 MB of bundle. Excluding them sheds
 *     bundle weight without duplicating code that's already on disk
 *     in the RPM. Node's ESM resolver walks up from the bundle's
 *     directory (/usr/share/pipetree/bin/pipetree.js) and finds them
 *     at /usr/share/pipetree/node_modules. Both the bundle and
 *     node_modules come from the same `npm ci` per release, so
 *     version skew is impossible.
 *
 * exifr is pure JS and gets bundled inline (see the rationale by
 * the esbuild call below).
 *
 * The `createRequire` banner exists because some dependencies
 * (most notably dotenv) still emit CJS `require()` calls that
 * ESM mode can't satisfy on its own.
 *
 * Pairs with the spec's `npm prune --omit=dev` — the prune removes
 * tsx / typescript / esbuild / etc. but preserves every runtime dep
 * the externals list above expects to resolve against.
 */
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { createProgram } from "../src/cli/program";

const outdir = "bin";
const outfile = `${outdir}/pipetree.js`;
const manifestPath = `${outdir}/cli-manifest.json`;

await mkdir(outdir, { recursive: true });

// Match the SENTRY_RELEASE shape that next.config.ts inlines into
// the Next bundle (`pipetree@${version}`). The CLI bundle runs
// outside Next's runtime, so we have to inline the same identifier
// here via esbuild's `define` — otherwise Sentry events from cron
// jobs tag `release: undefined` because prod's env file doesn't
// carry SENTRY_RELEASE (it's a build-time concept, not a runtime
// config knob). SENTRY_DSN rides the same rule: build-time env,
// inlined here, absent from prod's env file — unset at build →
// empty → Sentry init no-ops (see src/lib/sentry-config.ts).
const { version } = JSON.parse(await readFile("./package.json", "utf-8")) as { version: string };
const sentryRelease = `pipetree@${version}`;

await build({
  entryPoints: ["src/cli/index.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  outfile,
  // exifr is pure JS — bundle it inline so the CLI doesn't need
  // it resolvable at runtime. libheif-js stays external because
  // it ships a .wasm that esbuild can't inline reliably; it's
  // present in the artifact's node_modules/ at runtime alongside
  // sharp / prisma / argon2. @sentry/* and zod are pure JS but
  // big — externalizing sheds ~2.5 MB of bundle weight that the
  // RPM's node_modules already carries. See header docstring.
  external: ["sharp", "@prisma/*", "prisma", "@node-rs/argon2", "libheif-js", "@sentry/*", "zod"],
  define: {
    "process.env.SENTRY_RELEASE": JSON.stringify(sentryRelease),
    "process.env.SENTRY_DSN": JSON.stringify(process.env.SENTRY_DSN ?? ""),
  },
  // The shebang lives in src/cli/index.ts and esbuild preserves it.
  // The banner only adds the createRequire shim that lets bundled
  // CJS deps (e.g. dotenv) call require() inside an ESM module.
  banner: {
    js: [
      `import { createRequire } from "module";`,
      `const require = createRequire(import.meta.url);`,
    ].join("\n"),
  },
  logLevel: "info",
});

await chmod(outfile, 0o755);

// Introspect the program to capture registered subcommands. Single
// source of truth — no risk of drift between the CLI and the
// manifest file consumers read.
const program = createProgram();
const subcommands = program.commands.map((c) => c.name()).sort();
const manifest = {
  binary: outfile,
  subcommands,
};
await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
console.log(
  `  ${manifestPath} (${subcommands.length} subcommand${subcommands.length === 1 ? "" : "s"})`,
);

// --check smoke: invoke the bundle. The CLI's --check exits 0
// after module-level imports + Sentry init, before Commander runs.
// Catches ERR_MODULE_NOT_FOUND and bundling regressions at build
// time instead of at first operator invocation. Same shape as
// build-server.ts and build-seed.ts.
const probe = spawnSync(process.execPath, [outfile, "--check"], {
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: "", SENTRY_DSN: "" },
});
if (probe.status !== 0) {
  console.error(`[build-cli] --check smoke failed (exit ${probe.status})`);
  process.exit(1);
}
