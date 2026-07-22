/**
 * Notification scheduling and sending logic.
 * Used by the `notifications:dispatch` CLI subcommand, scheduled
 * per-minute by the shipped systemd timer.
 */

import { addDays } from "date-fns";
import prisma from "@/lib/db";
import { now, getToday } from "@/lib/timezone";
import { getSetting } from "@/lib/settings";
import { sendWarningReminder, sendLateNotification } from "@/lib/email/mailer";
import {
  NotificationChannel,
  ScheduledNotificationType,
  SubmissionStatus,
} from "@/lib/enum-metadata";
import { getDisplayName } from "@/lib/name-utils";

/**
 * Check if a notification was already sent today for a given key.
 * Recipient key is opaque — callers can use email, `email:submissionId`, etc.
 */
async function wasAlreadySentToday(
  type: ScheduledNotificationType,
  recipient: string,
): Promise<boolean> {
  const today = getToday();
  const tomorrow = addDays(today, 1);

  const existing = await prisma.sentNotification.findFirst({
    where: {
      type,
      recipient,
      sentAt: { gte: today, lt: tomorrow },
    },
  });

  return existing !== null;
}

/**
 * Record that a notification was sent.
 */
async function recordSentNotification(
  type: ScheduledNotificationType,
  recipient: string,
): Promise<void> {
  await prisma.sentNotification.create({
    data: {
      type,
      recipient,
      channel: NotificationChannel.email,
      sentAt: now(),
    },
  });
}

/**
 * Get drafts created today that haven't been submitted yet.
 *
 * Scoped to `createdAt` within today — drafts from previous days (abandoned
 * work, forgotten drafts) do NOT trigger notifications. Also filtered by
 * user opt-in (`notifyReminders`) and that they have an email.
 */
async function getTodaysUnsubmittedDrafts(): Promise<
  { submissionId: number; userEmail: string; userName: string }[]
> {
  const today = getToday();
  const tomorrow = addDays(today, 1);

  const draftLogs = await prisma.submission.findMany({
    where: {
      createdAt: { gte: today, lt: tomorrow },
      status: SubmissionStatus.draft,
      user: { active: true, notifyReminders: true },
    },
    select: {
      id: true,
      user: { select: { email: true, firstName: true, lastName: true } },
    },
  });

  return draftLogs.map((log) => ({
    submissionId: log.id,
    userEmail: log.user.email,
    userName: getDisplayName(log.user),
  }));
}

/**
 * Send warning reminders for drafts created today that haven't been submitted.
 * Called at soft cutoff time. One email per draft, deduped per submission.
 */
export async function sendWarningReminders(): Promise<{
  sent: number;
  operators: string[];
}> {
  console.log(`[Notifications] Checking warning reminders at ${now().toISOString()}`);

  const drafts = await getTodaysUnsubmittedDrafts();

  if (drafts.length === 0) {
    console.log("[Notifications] No unsubmitted drafts - no warnings needed");
    return { sent: 0, operators: [] };
  }

  let sent = 0;
  const sentNames: string[] = [];

  for (const draft of drafts) {
    const dedupKey = `${draft.userEmail}:${draft.submissionId}`;
    if (await wasAlreadySentToday(ScheduledNotificationType.warning_reminder, dedupKey)) {
      continue;
    }

    try {
      await sendWarningReminder(draft.submissionId);
      await recordSentNotification(ScheduledNotificationType.warning_reminder, dedupKey);
      sent++;
      sentNames.push(draft.userName);
    } catch (err) {
      console.error(
        `[Notifications] Failed to send warning for submission ${draft.submissionId}:`,
        err,
      );
    }
  }

  if (sent > 0) {
    console.log(`[Notifications] Warning reminders sent to: ${sentNames.join(", ")}`);
  }

  return { sent, operators: sentNames };
}

/**
 * Send late notifications for drafts created today that haven't been submitted.
 * Called at hard cutoff time. One email per draft, deduped per submission.
 */
export async function sendLateNotifications(): Promise<{
  sent: number;
  operators: string[];
}> {
  console.log(`[Notifications] Checking late notifications at ${now().toISOString()}`);

  const drafts = await getTodaysUnsubmittedDrafts();

  if (drafts.length === 0) {
    console.log("[Notifications] No unsubmitted drafts - no late notifications needed");
    return { sent: 0, operators: [] };
  }

  let sent = 0;
  const sentNames: string[] = [];

  for (const draft of drafts) {
    const dedupKey = `${draft.userEmail}:${draft.submissionId}`;
    if (await wasAlreadySentToday(ScheduledNotificationType.late_notification, dedupKey)) {
      continue;
    }

    try {
      await sendLateNotification(draft.submissionId);
      await recordSentNotification(ScheduledNotificationType.late_notification, dedupKey);
      sent++;
      sentNames.push(draft.userName);
    } catch (err) {
      console.error(
        `[Notifications] Failed to send late notification for submission ${draft.submissionId}:`,
        err,
      );
    }
  }

  if (sent > 0) {
    console.log(`[Notifications] Late notifications sent to: ${sentNames.join(", ")}`);
  }

  return { sent, operators: sentNames };
}

/**
 * Check if it's time to send a notification.
 * Returns true if current time is at or past the cutoff time.
 */
export async function isTimeForNotification(
  settingKey: "softCutoffTime" | "hardCutoffTime",
): Promise<boolean> {
  const current = now();
  const currentTime = `${String(current.getHours()).padStart(2, "0")}:${String(current.getMinutes()).padStart(2, "0")}`;
  const settingTime = await getSetting(settingKey);

  return currentTime >= settingTime;
}
