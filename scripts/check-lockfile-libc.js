// Lockfile libc-discriminator guard — the ROOT-cause check for the musl-prebuild
// failure mode.
//
// Linux native prebuilds ship a glibc and a musl variant of each
// (os, cpu) target, distinguished ONLY by the `libc` field
// (`["glibc"]` vs `["musl"]`). That field is what makes `npm ci` resolve
// the right one: install the glibc build we rely on, skip the musl build.
// Strip it and both collapse to a bare `os:linux, cpu:x64` entry — the
// musl `.node` files then install alongside glibc on the build/CI runner,
// rpmbuild adds `Requires: libc.musl-*`, and `dnf upgrade` breaks on prod.
// That was the musl-prebuild outage.
//
// npm strips `libc` on its own (npm/cli#4828 + #8514): when it regenerates
// the lockfile over an existing node_modules it drops foreign-platform
// optional-dep metadata, and `libc` isn't in the abbreviated packument it
// resolves from. Verified: in a stripped lockfile EVERY linux-x64 prebuild
// — the glibc/gnu ones too, not just musl — loses `libc`. It only comes
// back via a clean-slate resolution (`npm run lockfile:regen`).
//
// So we check the thing we actually rely on: that `libc` is present and
// correct on each discriminated linux-x64 prebuild — glibc tagged
// ["glibc"], musl tagged ["musl"]. Checking the lockfile directly (the
// real defect) rather than the downstream musl-on-disk symptom means this
// is dependency-free and runs anywhere: pre-commit (lint-staged), locally,
// and in CI before `npm ci` — including on the Windows dev box where the
// symptom guard can never fire.
//
// Scope is x64: every host we build and run on is x64, so a non-x64
// prebuild is excluded by cpu mismatch regardless of its libc field. A
// universal linux binary (e.g. esbuild's @esbuild/linux-x64) carries
// neither a gnu nor a musl token and is correctly skipped — it has no
// sibling to discriminate against.
//
// Usage: node scripts/check-lockfile-libc.js [path-to-package-lock.json]

import { readFileSync } from "node:fs";

const lockPath = process.argv[2] ?? "package-lock.json";
const lock = JSON.parse(readFileSync(lockPath, "utf8"));

const offenders = [];
for (const [treePath, meta] of Object.entries(lock.packages ?? {})) {
  if (!treePath) continue; // the root project node
  const name = treePath.split("node_modules/").pop();
  if (!Array.isArray(meta.os) || !meta.os.includes("linux")) continue;
  if (!Array.isArray(meta.cpu) || !meta.cpu.includes("x64")) continue;
  // A libc-discriminated prebuild names its variant: `…-musl` /
  // `…linuxmusl-…` (musl) or `…-gnu` (glibc). Anything else on linux-x64
  // is either a universal binary or a non-discriminated package — its
  // libc field isn't load-bearing, so skip it.
  const isMusl = /musl/i.test(name);
  const isGnu = /gnu/i.test(name);
  if (!isMusl && !isGnu) continue;
  const want = isMusl ? "musl" : "glibc";
  if (!Array.isArray(meta.libc) || !meta.libc.includes(want)) {
    offenders.push(
      `${name}  (expected libc:["${want}"], got ${JSON.stringify(meta.libc ?? null)})`,
    );
  }
}

if (offenders.length > 0) {
  console.error(
    `${lockPath}: ${offenders.length} linux-x64 prebuild(s) missing their libc discriminator.\n` +
      `npm ci can no longer tell glibc from musl, so the musl builds install on glibc\n` +
      `(the musl-prebuild failure mode). Fix by regenerating clean: \`npm run lockfile:regen\`.\n`,
  );
  for (const line of offenders) console.error(`  - ${line}`);
  process.exit(1);
}

console.log(
  `lockfile libc guard: OK — every discriminated linux-x64 prebuild in ${lockPath} is libc-tagged.`,
);
