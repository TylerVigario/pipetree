import type { Command } from "commander";
import prisma from "@/lib/db";
import { lockOverdueSubmissions } from "@/lib/submissions/lock-overdue";

export function register(program: Command): void {
  program
    .command("submissions:lock-overdue")
    .description(
      "Lock submitted submissions that have been sitting unlocked past the 12h cutoff. Idempotent. Audited as system actor. Scheduled hourly by the shipped pipetree-submissions-lock-overdue.timer; safe to invoke manually any time.",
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
  const { locked, ids } = await lockOverdueSubmissions();
  if (locked > 0) {
    process.stderr.write(
      `Locked ${locked} overdue submission${locked === 1 ? "" : "s"}: ${ids.join(", ")}.\n`,
    );
  }
}
