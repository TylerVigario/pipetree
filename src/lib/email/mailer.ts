import nodemailer from "nodemailer";
import { render } from "@react-email/components";
import * as Sentry from "@sentry/nextjs";
import prisma from "@/lib/db";
import { readBrand, type Brand } from "@/lib/brand";
import { formatTime, now } from "@/lib/timezone";
import { getSetting } from "@/lib/settings";
import { ResultCode, UserRole } from "@/lib/enum-metadata";
import { SubmissionReceivedEmail } from "@/emails/submission-received";
import { SubmissionLateEmail } from "@/emails/submission-late";
import { InviteEmail } from "@/emails/invite";
import { PasswordResetEmail } from "@/emails/password-reset";
import { buildSubmissionStats } from "@/lib/submissions/submission-stats";
import { getProjectCompletion } from "@/lib/infrastructure/pipe-tree";

// SMTP configuration from environment. Transport-agnostic by design:
// any SMTP-speaking service works (SES via its SMTP endpoint,
// Postmark, SendGrid, Mailgun, Resend, local Postfix relay) — the
// app never speaks vendor APIs directly. SMTP_HOST + SMTP_FROM are
// required (runtime-config enforces it at boot).
//
// Two officially-supported transport modes:
//
//   1. Real SMTP — any value other than `stdout`. The dispatch path
//      goes through nodemailer's network transport.
//
//   2. Stdout — `SMTP_HOST=stdout`. Documented dev-mode value.
//      Nodemailer's stream transport renders the full RFC 822
//      message; mailer.ts writes it to stderr instead of
//      dispatching. SMTP_FROM is still required so template
//      construction stays uniform across modes. Other recommended
//      dev option (full SMTP code-path exercise): point at a local
//      Mailpit on 127.0.0.1:1025.
//
// Auth is optional in real-SMTP mode. Set BOTH SMTP_USER + SMTP_PASS
// to authenticate (the typical direct-provider model); leave both
// empty for a localhost relay where the host permits the local
// socket without auth. SMTP_FROM_NAME defaults to the current
// brand's appName so undecorated installs send "<App Name> <addr>"
// rather than a bare address; operators with a sender label that
// differs from the in-app brand set SMTP_FROM_NAME explicitly.
const smtpConfig = {
  host: process.env.SMTP_HOST,
  port: process.env.SMTP_PORT ? parseInt(process.env.SMTP_PORT, 10) : undefined,
  user: process.env.SMTP_USER,
  pass: process.env.SMTP_PASS,
  fromAddr: process.env.SMTP_FROM,
  fromNameOverride: process.env.SMTP_FROM_NAME, // empty/unset → fall through to brand.appName
  replyTo: process.env.SMTP_REPLY_TO,
  // TLS cert validation toggle. Default true — matches nodemailer's
  // own default and is the right posture for direct-vendor transports
  // that cross the public internet. Operators running the canonical
  // `app → localhost Postfix → vendor` loopback topology (where Postfix
  // presents a self-signed snakeoil cert on the loopback interface)
  // set SMTP_TLS_REJECT_UNAUTHORIZED=false. MITM isn't in scope on
  // loopback, so cert validation there is theater that breaks the
  // send path without buying real security.
  tlsRejectUnauthorized: process.env.SMTP_TLS_REJECT_UNAUTHORIZED !== "false",
};

const STDOUT_TRANSPORT = smtpConfig.host === "stdout";
const SMTP_AUTHED = Boolean(smtpConfig.user && smtpConfig.pass);

/**
 * Log mailer transport configuration at startup.
 */
export function logSmtpStatus(): void {
  if (STDOUT_TRANSPORT) {
    console.log("[Mailer] SMTP_HOST=stdout — outbound emails will be written to stderr");
    return;
  }
  const auth = SMTP_AUTHED ? "AUTHED" : "no-auth";
  const tls = smtpConfig.tlsRejectUnauthorized ? "tls-verify=ON" : "tls-verify=OFF";
  console.log(
    `[Mailer] SMTP configured: ${smtpConfig.host}:${smtpConfig.port ?? 25} (${auth}, ${tls})`,
  );
}

// App URL for email links
const APP_URL = process.env.BETTER_AUTH_URL;

// Compose the SMTP `From` header using the current brand. Per-send
// rather than module-init so admin brand edits propagate without a
// service restart. SMTP_FROM is runtime-required (runtime-config
// refuses to boot if unset), so fromAddr is always populated.
function smtpFrom(brand: Brand): string {
  const displayName = smtpConfig.fromNameOverride || brand.appName;
  return `"${displayName}" <${smtpConfig.fromAddr}>`;
}

// Transporter — branches on STDOUT_TRANSPORT. The stream transport
// renders the full RFC 822 message into `info.message` (Buffer)
// without touching the network; sendEmail writes that buffer to
// stderr.
const transporter = STDOUT_TRANSPORT
  ? nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" })
  : nodemailer.createTransport({
      host: smtpConfig.host,
      port: smtpConfig.port,
      // `secure: false` + STARTTLS on the standard submission port
      // (587) is what every modern SMTP relay (SES, Postmark,
      // SendGrid, Mailgun, Resend) accepts. `secure: true` only
      // fits the legacy 465 implicit-TLS endpoints, which the major
      // providers still offer but no longer recommend.
      secure: false,
      // Cert validation defaults true to protect direct-vendor sends
      // over the public internet. The flip-side is the loopback
      // topology — operators running `app → localhost Postfix → vendor`
      // set SMTP_TLS_REJECT_UNAUTHORIZED=false because the local relay
      // typically presents a self-signed snakeoil cert (no trust
      // anchor) and the transport never leaves the host.
      tls: { rejectUnauthorized: smtpConfig.tlsRejectUnauthorized },
      ...(SMTP_AUTHED && { auth: { user: smtpConfig.user, pass: smtpConfig.pass } }),
    });

interface SendOptions {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
  from: string;
}

/**
 * Get email addresses of admins/managers who want new submission notifications
 */
export async function getNewSubmissionRecipients(): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: {
      active: true,
      notifyNewSubmissions: true,
      role: { in: [UserRole.admin, UserRole.manager] },
    },
    select: { email: true },
  });

  return users.map((u) => u.email);
}

export async function sendEmail(options: SendOptions): Promise<boolean> {
  const recipients = Array.isArray(options.to) ? options.to.join(", ") : options.to;

  if (!recipients) {
    console.log("[Mailer] No recipients, skipping email");
    return false;
  }

  // Wrap the send so transient failures (DNS hiccup, expired creds,
  // server timeout) surface in Sentry with template + recipient
  // context. Without this, callers like sendInviteEmail and
  // sendPasswordResetEmail re-throw a generic message and the
  // operator never knows their invite/reset didn't reach the user.
  // In stdout-transport mode the send is a render-only no-op (no
  // network call), so a throw indicates a payload / template
  // issue rather than a transport problem.
  let info: Awaited<ReturnType<typeof transporter.sendMail>>;
  try {
    info = await transporter.sendMail({
      from: options.from,
      replyTo: smtpConfig.replyTo,
      to: recipients,
      subject: options.subject,
      text: options.text,
      html: options.html,
    });
  } catch (err) {
    Sentry.captureException(err, {
      tags: { area: "email" },
      // Recipient on extras (not tags) — high-cardinality vs the
      // dashboard's grouping behavior. Subject on tags so dashboard
      // groups by template family (`Welcome to <appName>`, `Reset
      // your <appName> password`, etc.) rather than per-recipient
      // noise.
      extra: {
        recipients,
        recipientCount: Array.isArray(options.to) ? options.to.length : 1,
        subject: options.subject,
      },
    });
    throw err;
  }

  if (STDOUT_TRANSPORT) {
    // Nodemailer's stream transport puts the full RFC 822 message in
    // info.message as a Buffer when `buffer: true`. Frame it so it's
    // obvious in stderr / journald output that one outbound email
    // landed here instead of being dispatched.
    const banner = `[Mailer] stdout-transport — outbound email (${recipients}): ${options.subject}`;
    process.stderr.write(`\n--- ${banner} ---\n`);
    // Cast through unknown — nodemailer's SentMessageInfo type
    // doesn't surface the stream-transport-only `message` field, but
    // when `streamTransport: true` + `buffer: true` are set, the
    // returned info shape carries `message` as a Buffer per the
    // nodemailer docs ("Stream transport"). Guarded by the
    // STDOUT_TRANSPORT branch above, which is the only code path
    // that creates a stream transport.
    const message = (info as unknown as { message: Buffer }).message;
    process.stderr.write(message);
    process.stderr.write(`\n--- end ${info.messageId} ---\n`);
    return true;
  }

  console.log(`[Mailer] Sent email to ${recipients}: ${info.messageId}`);
  return true;
}

/**
 * Send an onboarding invite to a newly-created user. The invite URL
 * must already carry the raw one-time token as a path parameter —
 * the caller is responsible for generating the token, storing its
 * hash in Verification, and passing the full URL here.
 *
 * Render failures and SMTP failures throw — the caller decides
 * whether an invite that can't be delivered should also roll back
 * the User row that was just created.
 */
export async function sendInviteEmail(args: {
  to: string;
  firstName: string;
  username: string;
  inviteUrl: string;
}): Promise<void> {
  const brand = await readBrand();

  const html = await render(
    InviteEmail({
      appName: brand.appName,
      firstName: args.firstName,
      username: args.username,
      inviteUrl: args.inviteUrl,
    }),
  );

  const text = [
    `Hi ${args.firstName},`,
    "",
    "Your account has been created. Click the link below to set your password and sign in for the first time.",
    "",
    `Your username: ${args.username}`,
    "",
    `Set your password: ${args.inviteUrl}`,
    "",
    "This link expires in 72 hours. If it's no longer valid by the time you open this email, ask your admin to resend the invite.",
  ].join("\n");

  const ok = await sendEmail({
    to: args.to,
    subject: `Welcome to ${brand.appName} — set your password`,
    text,
    html,
    from: smtpFrom(brand),
  });

  if (!ok) {
    throw new Error("Invite email delivery failed");
  }
}

/**
 * Send a self-serve password reset email. Triggered by the
 * /api/password-reset/request route after validating that a user
 * with the given username or email exists. Caller owns token
 * generation + storage; this function only renders and dispatches.
 */
export async function sendPasswordResetEmail(args: {
  to: string;
  firstName: string;
  username: string;
  resetUrl: string;
}): Promise<void> {
  const brand = await readBrand();

  const html = await render(
    PasswordResetEmail({
      appName: brand.appName,
      firstName: args.firstName,
      username: args.username,
      resetUrl: args.resetUrl,
    }),
  );

  const text = [
    `Hi ${args.firstName},`,
    "",
    `Someone requested a password reset for your ${brand.appName} account. If that was you, click the link below to set a new password. If it wasn't, you can ignore this email — nothing will change.`,
    "",
    `Your username: ${args.username}`,
    "",
    `Reset your password: ${args.resetUrl}`,
    "",
    "This link expires in 1 hour. Any devices currently signed in under your account will be signed out as soon as the new password is set.",
  ].join("\n");

  const ok = await sendEmail({
    to: args.to,
    subject: `Reset your ${brand.appName} password`,
    text,
    html,
    from: smtpFrom(brand),
  });

  if (!ok) {
    throw new Error("Password reset email delivery failed");
  }
}

function formatFt(n: number): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
}

/**
 * Send a "submission received" email to PM+ recipients with rich stats
 * (footage, results, action items, flagged entries).
 */
export async function sendSuccessNotification(submissionId: number): Promise<void> {
  const recipients = await getNewSubmissionRecipients();
  if (recipients.length === 0) return;

  const stats = await buildSubmissionStats(submissionId);
  if (!stats) {
    console.error(`[Mailer] Could not build stats for submission ${submissionId}`);
    return;
  }

  // Enrich with project completion context
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: { projectId: true },
  });
  if (submission) {
    const completion = await getProjectCompletion(submission.projectId);
    stats.projectCompletion = {
      completionPct: completion.completionPct,
      addressesDone: completion.addresses.complete,
      addressesTotal: completion.addresses.total,
      mainlineComplete: completion.mainline.complete,
      mainlineTotal: completion.mainline.total,
    };
  }

  const brand = await readBrand();

  // Plain text body — not pretty but scannable
  const lines: string[] = [];
  lines.push(
    `${stats.operatorName} (${stats.operatorInitials}) submitted${stats.isLate ? " (LATE)" : ""}.`,
  );
  lines.push("");
  lines.push(`Project: ${stats.project}`);
  lines.push(`Work Date: ${stats.dateStr}`);
  lines.push(`Submitted: ${stats.submittedTimeStr}`);
  if (stats.truckName) lines.push(`Truck: ${stats.truckName}`);
  lines.push("");
  lines.push(
    `Totals: ${formatFt(stats.footage.totalFt)} ft · ${stats.counts.inspections} inspections · ${stats.counts.tapsDiscovered} taps · ${stats.counts.actionItems} action items`,
  );
  if (stats.addressesTouched) {
    lines.push(`Addresses: ${stats.addressesTouched} touched`);
  }
  if (stats.projectCompletion) {
    const pc = stats.projectCompletion;
    lines.push(
      `Project: ${pc.completionPct}% complete · ${pc.addressesDone}/${pc.addressesTotal} addresses · ${pc.mainlineComplete}/${pc.mainlineTotal} mainline`,
    );
  }
  if (stats.counts.inspections > 0) {
    lines.push(
      `Results: ${stats.results.success} success · ${stats.results.questionable} questionable · ${stats.results.unsuccessful} unsuccessful`,
    );
  }

  if (stats.actionItems.length > 0) {
    lines.push("");
    lines.push(`ACTION ITEMS (${stats.actionItems.length}):`);
    for (const item of stats.actionItems) {
      lines.push(`  ${item.icon} ${item.label}${item.description ? ` — ${item.description}` : ""}`);
    }
  }

  if (stats.flaggedEntries.length > 0) {
    lines.push("");
    lines.push(`NEEDS REVIEW (${stats.flaggedEntries.length}):`);
    for (const f of stats.flaggedEntries) {
      const icon = f.resultCode === ResultCode.questionable ? "⚠" : "✗";
      lines.push(`  ${icon} ${f.label} — "${f.notes}"`);
    }
  }

  lines.push("");
  lines.push(`View: ${APP_URL}/submissions/${submissionId}`);
  const text = lines.join("\n") + "\n";

  const html = await render(
    SubmissionReceivedEmail({ appName: brand.appName, stats, dashboardUrl: APP_URL! }),
  );

  const subjectIcon = stats.isLate ? "⏰" : "✓";
  const subjectLate = stats.isLate ? " [LATE]" : "";
  const footageSuffix = stats.footage.totalFt > 0 ? ` · ${formatFt(stats.footage.totalFt)} ft` : "";
  const actionSuffix = stats.counts.actionItems > 0 ? ` · ${stats.counts.actionItems} action` : "";

  await sendEmail({
    to: recipients,
    subject: `[${brand.appShortName}] ${subjectIcon} ${stats.operatorInitials} · ${stats.project}${footageSuffix}${actionSuffix}${subjectLate}`,
    text,
    html,
    from: smtpFrom(brand),
  });
}

/**
 * Format a 24-hour time string (HH:MM) to a friendly locale format with timezone.
 * e.g., "18:00" -> "6:00 PM PST"
 */
function formatTimeForLocale(time24: string): string {
  const [hour, minute] = time24.split(":").map(Number);
  // Create a date in Pacific timezone for correct time display
  const current = now();
  const date = new Date(current);
  date.setHours(hour, minute, 0, 0);

  return formatTime(date, {
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

/**
 * Build the plain-text body for warning/late reminders.
 */
function buildReminderText(
  stats: Awaited<ReturnType<typeof buildSubmissionStats>> & object,
  deadlineFormatted: string,
  variant: "warning" | "late",
): string {
  const isLate = variant === "late";
  const lines: string[] = [];
  lines.push(`Hi ${stats.operatorName},`);
  lines.push("");
  if (isLate) {
    lines.push(`The ${deadlineFormatted} deadline passed — your draft is now marked late.`);
  } else {
    lines.push(`Heads up — your ${stats.project} draft hasn't been submitted yet.`);
    lines.push(`Submit by ${deadlineFormatted} to avoid the late stamp.`);
  }
  lines.push("");
  lines.push(`Project: ${stats.project}`);
  if (stats.truckName) lines.push(`Truck: ${stats.truckName}`);
  if (stats.footage.totalFt > 0 || stats.counts.inspections > 0) {
    lines.push(
      `So far: ${formatFt(stats.footage.totalFt)} ft · ${stats.counts.inspections} inspections · ${stats.counts.tapsDiscovered} taps`,
    );
  } else {
    lines.push("Your draft has no entries yet.");
  }
  lines.push("");
  lines.push(`Submit: ${APP_URL}/submissions/${stats.submissionId}`);
  return lines.join("\n") + "\n";
}

/**
 * Send warning reminder for a draft that hasn't been submitted yet (soft cutoff).
 */
export async function sendWarningReminder(submissionId: number): Promise<void> {
  const stats = await buildSubmissionStats(submissionId);
  if (!stats || !stats.operatorInitials) {
    console.error(`[Mailer] Could not build stats for draft ${submissionId}`);
    return;
  }

  // Fetch operator email
  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: { user: { select: { email: true } } },
  });
  const operatorEmail = submission?.user.email;
  if (!operatorEmail) return;

  const [hardCutoff, brand] = await Promise.all([getSetting("hardCutoffTime"), readBrand()]);
  const deadlineFormatted = formatTimeForLocale(hardCutoff);

  const text = buildReminderText(stats, deadlineFormatted, "warning");
  const html = await render(
    SubmissionLateEmail({
      appName: brand.appName,
      stats,
      dashboardUrl: APP_URL!,
      deadlineFormatted,
      variant: "warning",
    }),
  );

  await sendEmail({
    to: operatorEmail,
    subject: `[${brand.appShortName}] ⏰ Submit by ${deadlineFormatted} · ${stats.project}`,
    text,
    html,
    from: smtpFrom(brand),
  });

  console.log(`[Mailer] Sent warning reminder to ${operatorEmail} for submission ${submissionId}`);
}

/**
 * Send late notification for a draft that missed the hard cutoff.
 */
export async function sendLateNotification(submissionId: number): Promise<void> {
  const stats = await buildSubmissionStats(submissionId);
  if (!stats || !stats.operatorInitials) {
    console.error(`[Mailer] Could not build stats for draft ${submissionId}`);
    return;
  }

  const submission = await prisma.submission.findUnique({
    where: { id: submissionId },
    select: { user: { select: { email: true } } },
  });
  const operatorEmail = submission?.user.email;
  if (!operatorEmail) return;

  const [hardCutoff, brand] = await Promise.all([getSetting("hardCutoffTime"), readBrand()]);
  const deadlineFormatted = formatTimeForLocale(hardCutoff);

  const text = buildReminderText(stats, deadlineFormatted, "late");
  const html = await render(
    SubmissionLateEmail({
      appName: brand.appName,
      stats,
      dashboardUrl: APP_URL!,
      deadlineFormatted,
      variant: "late",
    }),
  );

  await sendEmail({
    to: operatorEmail,
    subject: `[${brand.appShortName}] ⚠ Your ${stats.project} log is now late`,
    text,
    html,
    from: smtpFrom(brand),
  });

  console.log(`[Mailer] Sent late notification to ${operatorEmail} for submission ${submissionId}`);
}
