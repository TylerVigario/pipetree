/**
 * `npm run clean` — wipe build artifacts + caches.
 *
 * Each path is force-removed if present and skipped if not. No
 * shelling out; pure Node fs. Extracted from a `node -e "..."`
 * one-liner in package.json so the list is readable + diffable.
 */
import { rmSync } from "node:fs";

const targets = [".next", "bin", "server.js", "node_modules/.cache", ".eslintcache"];

for (const path of targets) {
  rmSync(path, { recursive: true, force: true });
}
