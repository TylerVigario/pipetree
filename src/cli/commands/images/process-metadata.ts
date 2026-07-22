import type { Command } from "commander";
import fs from "node:fs/promises";
import path from "node:path";
import exifr from "exifr";
import prisma from "@/lib/db";
import { confirm } from "../../shared/prompts";
import { requireStoragePath } from "../../shared/storage";
import { FileType } from "@/lib/enum-metadata";

interface ProcessOpts {
  project?: string;
  dryRun?: boolean;
  force?: boolean;
}

interface ExifSummary {
  latitude: number | null;
  longitude: number | null;
  capturedAt: Date | null;
}

interface ExifrResult {
  latitude?: number;
  longitude?: number;
  DateTimeOriginal?: Date | string;
  CreateDate?: Date | string;
  ModifyDate?: Date | string;
}

export function register(program: Command): void {
  program
    .command("images:process-metadata")
    .description(
      "Backfill EXIF capture metadata (lat/lng, capturedAt) for photos uploaded before the metadata feature shipped.",
    )
    .option("--project <id>", "only process entries in this project")
    .option("--dry-run", "report counts, make no changes")
    .option("--force", "skip confirmation prompt")
    .action(async (opts: ProcessOpts) => {
      try {
        await run(opts);
      } finally {
        await prisma.$disconnect();
      }
    });
}

async function run(opts: ProcessOpts): Promise<void> {
  const storagePath = requireStoragePath();
  const projectId = parseProjectId(opts.project);

  // Image-only — EXIF doesn't apply to PDFs. Filter on FileType.
  // Capture metadata lives in the ImageMetadata sidecar now, so we
  // include it explicitly and walk it per-row.
  const where = {
    fileType: FileType.image,
    ...(projectId ? { submission: { projectId } } : {}),
  };

  const total = await prisma.attachment.count({ where });
  const scope = projectId ? `project ${projectId}` : "all projects";
  process.stderr.write(`Scanning ${total} photo${total === 1 ? "" : "s"} in ${scope}.\n`);
  if (total === 0) return;

  if (!opts.dryRun && !opts.force) {
    if (!(await confirm(`Scan ${total} photo${total === 1 ? "" : "s"} and backfill EXIF?`))) {
      process.stderr.write("Aborted.\n");
      return;
    }
  }

  const rows = await prisma.attachment.findMany({
    where,
    select: {
      id: true,
      filePath: true,
      createdAt: true,
      imageMetadata: {
        select: { latitude: true, longitude: true, capturedAt: true },
      },
    },
    orderBy: { id: "asc" },
  });

  let scanned = 0;
  let gpsFilled = 0;
  let capturedAtFilled = 0;
  let noExif = 0;
  let missing = 0;

  for (const row of rows) {
    scanned++;

    const im = row.imageMetadata;
    if (!im) {
      // Image attachment without an ImageMetadata sidecar — shouldn't
      // happen post-migration, but skip safely.
      missing++;
      continue;
    }

    // Only attempt EXIF when at least one field could be filled.
    // lat/lng eligible when both null. capturedAt eligible when it
    // equals createdAt (the migration backfill — real captures
    // differ from createdAt by at least upload latency).
    const gpsEligible = im.latitude === null && im.longitude === null;
    const capturedAtEligible = im.capturedAt.getTime() === row.createdAt.getTime();
    if (!gpsEligible && !capturedAtEligible) continue;

    const exif = await readExif(path.join(storagePath, row.filePath));
    if (exif === null) {
      missing++;
      continue;
    }

    const updates: { latitude?: number; longitude?: number; capturedAt?: Date } = {};
    if (gpsEligible && exif.latitude !== null && exif.longitude !== null) {
      updates.latitude = exif.latitude;
      updates.longitude = exif.longitude;
    }
    if (capturedAtEligible && exif.capturedAt !== null) {
      updates.capturedAt = exif.capturedAt;
    }

    if (Object.keys(updates).length === 0) {
      noExif++;
      continue;
    }

    if (updates.latitude !== undefined) gpsFilled++;
    if (updates.capturedAt !== undefined) capturedAtFilled++;

    if (!opts.dryRun) {
      await prisma.imageMetadata.update({ where: { attachmentId: row.id }, data: updates });
    }

    if (scanned % 50 === 0) {
      process.stderr.write(`  ...${scanned}/${total}\n`);
    }
  }

  process.stderr.write(
    opts.dryRun ? `\nDry run — scanned ${scanned}/${total}.\n` : `\nScanned ${scanned}/${total}.\n`,
  );
  process.stderr.write(`  ${gpsFilled} ${opts.dryRun ? "would get" : "got"} GPS lat/lng.\n`);
  process.stderr.write(
    `  ${capturedAtFilled} ${opts.dryRun ? "would get" : "got"} a corrected capturedAt.\n`,
  );
  process.stderr.write(`  ${noExif} had no usable EXIF.\n`);
  if (missing > 0) {
    process.stderr.write(`  ${missing} original${missing === 1 ? "" : "s"} not found on disk.\n`);
  }
}

async function readExif(filePath: string): Promise<ExifSummary | null> {
  let buffer: Buffer;
  try {
    buffer = await fs.readFile(filePath);
  } catch {
    return null;
  }
  try {
    const data = (await exifr.parse(buffer, {
      gps: true,
      pick: ["DateTimeOriginal", "CreateDate", "ModifyDate"],
    })) as ExifrResult | undefined;
    if (!data) return { latitude: null, longitude: null, capturedAt: null };

    const ts = data.DateTimeOriginal ?? data.CreateDate ?? data.ModifyDate;
    const capturedAt =
      ts instanceof Date && !Number.isNaN(ts.getTime())
        ? ts
        : typeof ts === "string"
          ? new Date(ts)
          : null;

    return {
      latitude: typeof data.latitude === "number" ? data.latitude : null,
      longitude: typeof data.longitude === "number" ? data.longitude : null,
      capturedAt: capturedAt && !Number.isNaN(capturedAt.getTime()) ? capturedAt : null,
    };
  } catch {
    return { latitude: null, longitude: null, capturedAt: null };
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
