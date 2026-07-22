import type { Command } from "commander";
import prisma from "@/lib/db";
import { sweepOrphanedFiles } from "@/lib/files/sweep";

export function register(program: Command): void {
  program
    .command("files:sweep")
    .description(
      "Reap stale soft-deleted drafts (DraftEntry.removedAt past retention) and " +
        "unlink orphaned file blobs in $STORAGE_PATH (files not referenced by any " +
        "live Attachment row). Run on a daily systemd timer; idempotent.",
    )
    .action(async () => {
      try {
        await run();
      } finally {
        await prisma.$disconnect();
      }
    });
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KiB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MiB`;
  return `${(n / 1024 ** 3).toFixed(2)} GiB`;
}

async function run(): Promise<void> {
  const result = await sweepOrphanedFiles();
  // Always log a line — operators grepping for sweep activity get a
  // signal even on an empty steady-state run (matches the
  // uploads:sweep idiom).
  process.stderr.write(
    `files:sweep — drafts reaped: ${result.draftsReaped}, ` +
      `orphan files unlinked: ${result.filesUnlinked}` +
      (result.bytesReclaimed > 0 ? ` (${formatBytes(result.bytesReclaimed)} reclaimed)` : "") +
      `\n`,
  );
}
