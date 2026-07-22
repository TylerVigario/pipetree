/**
 * Pre-generate OpenAPI spec for the API docs page.
 *
 * Output: public/docs/openapi.json
 * Run via: npm run docs:api (also runs as predev/prebuild)
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { generateOpenAPISpec } from "../src/lib/openapi";

const ROOT = resolve(import.meta.dirname, "..");
const outDir = resolve(ROOT, "public/docs");
mkdirSync(outDir, { recursive: true });

const spec = generateOpenAPISpec();
writeFileSync(resolve(outDir, "openapi.json"), JSON.stringify(spec, null, 2));

const paths = spec.paths as Record<string, Record<string, unknown>> | undefined;
const pathCount = Object.keys(paths ?? {}).length;
const methodCount = Object.values(paths ?? {}).reduce((n, p) => n + Object.keys(p).length, 0);

console.log("✅ Generated API docs (%d paths, %d methods)", pathCount, methodCount);
