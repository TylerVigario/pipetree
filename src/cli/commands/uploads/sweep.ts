import type { Command } from "commander";
import prisma from "@/lib/db";
import { sweepExpiredUploadSessions } from "@/lib/uploads/sweep";

export function register(program: Command): void {
  program
    .command("uploads:sweep")
    .description(
      "GC UploadSession rows past expiresAt (sessions abandoned mid-upload by lost devices). Idempotent — empty steady-state is a single indexed query. Run on a 5-minute systemd timer.",
    )
    .action(async () => {
      try {
        await run();
      } finally {
        await prisma.$disconnect();
      }
    });
}

async function run(): Promise<void> {
  const { swept, tracesPruned } = await sweepExpiredUploadSessions();
  if (swept > 0) {
    process.stderr.write(`Swept ${swept} expired upload session${swept === 1 ? "" : "s"}.\n`);
  }
  if (tracesPruned > 0) {
    process.stderr.write(
      `Pruned ${tracesPruned} upload trace${tracesPruned === 1 ? "" : "s"} past the 30-day TTL.\n`,
    );
  }
}
