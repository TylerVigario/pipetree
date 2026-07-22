/**
 * print-doc — render a docs/ markdown file to PDF via typst.
 *
 * Usage:
 *   npx tsx scripts/print-doc.ts [--landscape] [slug ...]
 *   npm run docs -- [--landscape] [slug ...]
 *
 * With no slugs, compiles every `*.md` file under `docs/` (excluding
 * `docs/print/` and `docs/styles/`).
 *
 * Slugs are flat — the script walks `docs/` recursively at startup and
 * builds a slug→absolute-path lookup. Pass the basename (no `.md`) and
 * the script resolves to its actual location regardless of subfolder.
 * If two docs share the same basename, the script errors loudly with
 * both paths so the user can disambiguate.
 *
 * `--landscape` flips the page to US Letter landscape — for wide
 * tables that overflow the default portrait width. Applies to every
 * slug compiled in the run.
 *
 * Output: mirrors the source path under `docs/` into `docs/print/` —
 * `docs/entry/entry-form.md` → `docs/print/entry/entry-form.pdf`,
 * `docs/testing.md` → `docs/print/testing.pdf`. Keeps browsing the
 * rendered output parallel to browsing the source.
 *
 * Requires `typst` on PATH. On Windows the script also checks the
 * common WinGet install location. On Linux and macOS typst is
 * expected to be on PATH via the usual package-manager install.
 */

import * as fs from "fs";
import * as path from "path";
import { fileURLToPath } from "url";
import { spawnSync } from "child_process";
import { parseArgs } from "node:util";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DOCS_ROOT = path.join(ROOT, "docs");
const EXCLUDE_DIRS = new Set(["print", "styles"]);

function die(msg: string, code = 1): never {
  console.error(`print-doc: ${msg}`);
  process.exit(code);
}

/**
 * On Windows, append the WinGet install location to PATH so the
 * script finds `typst.exe` even when WinGet didn't add it. No-op
 * on Linux and macOS — package managers put typst on PATH there.
 */
function augmentPathForWindows(): void {
  if (process.platform !== "win32") return;
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) return;

  const wingetDir = path.join(
    localAppData,
    "Microsoft",
    "WinGet",
    "Packages",
    "Typst.Typst_Microsoft.Winget.Source_8wekyb3d8bbwe",
    "typst-x86_64-pc-windows-msvc",
  );
  if (!fs.existsSync(wingetDir)) return;

  process.env.PATH = [process.env.PATH ?? "", wingetDir].join(path.delimiter);
}

/** Walk `docs/` and return every `<basename>.md` -> absolute path. */
function buildSlugLookup(): Map<string, string[]> {
  const lookup = new Map<string, string[]>();

  function walk(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (EXCLUDE_DIRS.has(entry.name)) continue;
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        const slug = entry.name.replace(/\.md$/, "");
        const list = lookup.get(slug) ?? [];
        list.push(full);
        lookup.set(slug, list);
      }
    }
  }

  walk(DOCS_ROOT);
  return lookup;
}

function resolveSlug(slug: string, lookup: Map<string, string[]>): string {
  const matches = lookup.get(slug);
  if (!matches || matches.length === 0) {
    die(`docs/**/${slug}.md not found`);
  }
  if (matches.length > 1) {
    const rel = matches.map((m) => path.relative(ROOT, m)).join(", ");
    die(`ambiguous slug "${slug}" — matches: ${rel}`);
  }
  return matches[0]!;
}

function compileDoc(slug: string, mdPath: string, landscape: boolean): void {
  // docs/<subdir>/<slug>.md → "<subdir>"; docs/<slug>.md → "".
  const subdir = path.relative(DOCS_ROOT, path.dirname(mdPath)).split(path.sep).join("/");
  const outPath = path.join("docs", "print", subdir, `${slug}.pdf`);
  // Mirror source layout: a nested source doc may land in a subdir
  // under docs/print/ that hasn't existed before. Create on demand.
  fs.mkdirSync(path.dirname(path.join(ROOT, outPath)), { recursive: true });
  // Convert to a project-root-relative POSIX path. Typst's read()
  // resolves leading `/` against --root, so passing
  // `/docs/<folder>/<slug>.md` works regardless of which subfolder
  // the doc lives in.
  const rootRel = "/" + path.relative(ROOT, mdPath).split(path.sep).join("/");
  const result = spawnSync(
    "typst",
    [
      "compile",
      "--root",
      ".",
      "--input",
      `slug=${slug}`,
      "--input",
      `md=${rootRel}`,
      "--input",
      `subdir=${subdir}`,
      "--input",
      `landscape=${landscape ? "true" : "false"}`,
      path.join("docs", "styles", "template.typ"),
      outPath,
    ],
    { stdio: "inherit", cwd: ROOT },
  );

  if (result.error && (result.error as NodeJS.ErrnoException).code === "ENOENT") {
    die("typst not on PATH — install via package manager or https://typst.app/");
  }
  if (result.status !== 0) process.exit(result.status ?? 1);

  console.log(outPath);
}

function main(): void {
  let parsed;
  try {
    parsed = parseArgs({
      options: {
        landscape: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
      allowPositionals: true,
    });
  } catch (err) {
    die((err as Error).message, 2);
  }
  if (parsed.values.help) {
    console.error("usage: print-doc [--landscape] [slug ...] (omit slugs to compile all)");
    process.exit(0);
  }
  const landscape = parsed.values.landscape ?? false;
  const slugs = parsed.positionals;

  const lookup = buildSlugLookup();
  const resolvedSlugs = slugs.length > 0 ? slugs : Array.from(lookup.keys()).sort();
  if (resolvedSlugs.length === 0) die("no .md files found in docs/");

  augmentPathForWindows();

  for (const slug of resolvedSlugs) {
    const mdPath = resolveSlug(slug, lookup);
    compileDoc(slug, mdPath, landscape);
  }
}

main();
