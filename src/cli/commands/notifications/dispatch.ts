import type { Command } from "commander";
import prisma from "@/lib/db";
import {
  isTimeForNotification,
  sendLateNotifications,
  sendWarningReminders,
} from "@/lib/notifications/notifications";

export function register(program: Command): void {
  program
    .command("notifications:dispatch")
    .description(
      "Send any warning reminders and late notifications whose threshold has been crossed since the last run. Idempotent via SentNotification dedup. Scheduled per-minute by the shipped pipetree-notifications-dispatch.timer; safe to invoke manually any time.",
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
  if (await isTimeForNotification("softCutoffTime")) {
    const { sent } = await sendWarningReminders();
    if (sent > 0) {
      process.stderr.write(`Sent ${sent} warning reminder${sent === 1 ? "" : "s"}.\n`);
    }
  }

  if (await isTimeForNotification("hardCutoffTime")) {
    const { sent } = await sendLateNotifications();
    if (sent > 0) {
      process.stderr.write(`Sent ${sent} late notification${sent === 1 ? "" : "s"}.\n`);
    }
  }
}
