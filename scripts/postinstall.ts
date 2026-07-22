/**
 * `npm postinstall` — runs after every `npm install` / `npm ci`.
 *
 * Two side-effects the runtime depends on:
 *
 *   1. `prisma generate` — regenerates the Prisma client into
 *      `generated/` so imports from `@generated/prisma/client`
 *      resolve to the freshly-installed `@prisma/client` engine.
 *      Required after every dep change that touches Prisma.
 *
 *   2. Copy pdfjs-dist's worker file from node_modules into
 *      `public/` so the browser can fetch it as a static asset.
 *      `pdfjs-dist/build/pdf.worker.min.mjs` is the file the
 *      `react-pdf` setup expects at `/pdf.worker.min.mjs`.
 *
 * Extracted from an inline `node -e "..."` chain in package.json
 * so each step is independently readable + diffable.
 */
import { copyFileSync } from "node:fs";
import { execSync } from "node:child_process";

// `execSync` (not `spawnSync` with shell:true) — avoids the Node 22+
// deprecation warning DEP0190 about arg-array + shell:true.
execSync("npx prisma generate", { stdio: "inherit" });

copyFileSync("node_modules/pdfjs-dist/build/pdf.worker.min.mjs", "public/pdf.worker.min.mjs");
