import type { Command } from "commander";
import fs from "node:fs/promises";
import path from "node:path";
import prisma from "@/lib/db";
import { buildPhotoVariants } from "@/lib/files/photo-variants";
import { confirm } from "../../shared/prompts";
import { requireStoragePath } from "../../shared/storage";
import { FileType } from "@/lib/enum-metadata";

interface GenerateOpts {
  project?: string;
  dryRun?: boolean;
  force?: boolean;
}

export function register(program: Command): void {
  program
    .command("images:generate")
    .description(
      "Regenerate photo variants (_opt + _thumb) from originals on disk. Originals are never touched.",
    )
    .option("--project <id>", "only process entries in this project")
    .option("--dry-run", "report counts, make no changes")
    .option("--force", "skip confirmation prompt")
    .action(async (opts: GenerateOpts) => {
      try {
        await run(opts);
      } finally {
        await prisma.$disconnect();
      }
    });
}

async function run(opts: GenerateOpts): Promise<void> {
  const storagePath = requireStoragePath();
  const projectId = parseProjectId(opts.project);

  // Image-only — variants don't apply to PDFs. Filter on the FileType
  // enum so the count + iteration only see image attachments.
  const where = {
    fileType: FileType.image,
    ...(projectId ? { submission: { projectId } } : {}),
  };

  const total = await prisma.attachment.count({ where });
  const scope = projectId ? `project ${projectId}` : "all projects";
  process.stderr.write(`Found ${total} photo${total === 1 ? "" : "s"} in ${scope}.\n`);
  if (total === 0) return;

  if (!opts.dryRun && !opts.force) {
    if (!(await confirm(`Regenerate variants for ${total} photo${total === 1 ? "" : "s"}?`))) {
      process.stderr.write("Aborted.\n");
      return;
    }
  }

  const rows = await prisma.attachment.findMany({
    where,
    select: { id: true, filePath: true },
    orderBy: { id: "asc" },
  });

  let regenerated = 0;
  let missing = 0;
  const failures: { id: number; filePath: string; message: string }[] = [];

  for (const row of rows) {
    const originalAbs = path.join(storagePath, row.filePath);
    const { optAbs, thumbAbs } = variantPaths(storagePath, row.filePath);

    let buffer: Buffer;
    try {
      buffer = await fs.readFile(originalAbs);
    } catch {
      missing++;
      continue;
    }

    if (opts.dryRun) {
      regenerated++;
    } else {
      try {
        const variants = await buildPhotoVariants(buffer);
        await Promise.all([
          fs.writeFile(optAbs, variants.opt),
          fs.writeFile(thumbAbs, variants.thumb),
        ]);
        regenerated++;
      } catch (err) {
        failures.push({
          id: row.id,
          filePath: row.filePath,
          message: err instanceof Error ? err.message : String(err),
        });
      }
    }

    if ((regenerated + failures.length) % 50 === 0) {
      process.stderr.write(`  ...${regenerated + failures.length}/${total}\n`);
    }
  }

  process.stderr.write(
    opts.dryRun
      ? `\nDry run — would regenerate ${regenerated}/${total}.\n`
      : `\nRegenerated ${regenerated}/${total}.\n`,
  );
  if (missing > 0) {
    process.stderr.write(`${missing} original${missing === 1 ? "" : "s"} not found on disk.\n`);
  }
  if (failures.length > 0) {
    process.stderr.write(`${failures.length} failed:\n`);
    for (const f of failures) {
      process.stderr.write(`  [${f.id}] ${f.filePath} — ${f.message}\n`);
    }
    process.exit(1);
  }
}

function parseProjectId(arg: string | undefined): number | null {
  if (!arg) return null;
  const n = Number(arg);
  if (!Number.isInteger(n) || n <= 0) {
    process.stderr.write(`--project must be a positive integer (got "${arg}").\n`);
    process.exit(1);
  }
  return n;
}

function variantPaths(storagePath: string, filePath: string): { optAbs: string; thumbAbs: string } {
  const opt = filePath.replace(/(\.\w+)$/, "_opt.jpg");
  const thumb = filePath.replace(/(\.\w+)$/, "_thumb.jpg");
  return {
    optAbs: path.join(storagePath, opt),
    thumbAbs: path.join(storagePath, thumb),
  };
}
