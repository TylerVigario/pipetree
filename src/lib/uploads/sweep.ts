/**
 * Periodic sweep for expired `UploadSession` rows. Sessions older than
 * `SESSION_TTL_MS` with no `complete` accumulate when an operator's
 * device is lost mid-upload, the truck loses LTE for >24h, etc.
 * Without GC the staging dirs fill disk over weeks.
 *
 * Wired into the `uploads:sweep` CLI subcommand on a 5-minute systemd
 * timer. The sweep is idempotent and cheap on the steady-state empty
 * case (`expiresAt` index → 0 rows).
 *
 * Crash counter: every session in this query at the time of sweep is
 * by definition abandoned — completed sessions are deleted by
 * `/complete`'s finalization lock, cancelled ones by `DELETE
 * /uploads/{id}`. So an `UploadSession` reaching its `expiresAt` is
 * the authoritative server-side signal that a client died mid-upload
 * (OS kill, lost device, intentional close, doesn't matter — the
 * upload didn't make it). We capture each one to Sentry as
 * `upload.abandoned` before tearing it down. Unlike the page-side
 * `bgfetch.reattach` counter (which only fires when the operator
 * comes back), this catches every dead client. 24h delay (one full
 * TTL) is fine for trend-level visibility — real-time alerting was
 * never the goal.
 *
 * See docs/platform/resumable-uploads.md "Cancel + GC".
 */

import * as Sentry from "@sentry/node";
import prisma from "@/lib/db";
import { maskToList } from "./received-mask";
import { tearDownSession } from "./session";

/** UploadTrace rows are diagnostics with a shelf life — 30 days
 *  comfortably covers "an operator reported something last week."
 *  Pruned here so traces ride the same 5-minute timer as session GC
 *  without their own unit. */
const TRACE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export async function sweepExpiredUploadSessions(): Promise<{
  swept: number;
  tracesPruned: number;
}> {
  const { count: tracesPruned } = await prisma.uploadTrace.deleteMany({
    where: { createdAt: { lt: new Date(Date.now() - TRACE_TTL_MS) } },
  });
  return { ...(await sweepSessions()), tracesPruned };
}

async function sweepSessions(): Promise<{ swept: number }> {
  const expired = await prisma.uploadSession.findMany({
    where: { expiresAt: { lt: new Date() } },
    select: {
      uploadId: true,
      submissionId: true,
      scope: true,
      scopeId: true,
      receivedMask: true,
      totalChunks: true,
      fileSize: true,
      fileType: true,
      createdAt: true,
      clientUserAgent: true,
      clientTabId: true,
    },
  });

  if (expired.length === 0) {
    return { swept: 0 };
  }

  let succeeded = 0;
  for (const s of expired) {
    // Capture per-session abandonment data BEFORE teardown so the
    // record still exists if the rm/delete throws below. Tags are
    // low-cardinality (scope, completion bucket) so Sentry's group
    // fingerprinting stays useful; full detail goes in extras.
    const received = maskToList(s.receivedMask, s.totalChunks).length;
    const percent = s.totalChunks === 0 ? 0 : Math.round((received / s.totalChunks) * 100);
    const ageHours = Math.round((Date.now() - s.createdAt.getTime()) / 3_600_000);
    Sentry.captureMessage("upload.abandoned", {
      level: "warning",
      tags: {
        area: "uploads.sweep",
        scope: s.scope,
        // Bucketed % so events group at a useful granularity. Per-%
        // grouping would shatter the dashboard.
        completionBucket:
          percent === 0
            ? "0"
            : percent === 100
              ? "100"
              : `${Math.floor(percent / 25) * 25}-${Math.floor(percent / 25) * 25 + 25}`,
      },
      extra: {
        uploadId: s.uploadId,
        submissionId: s.submissionId,
        scopeId: s.scopeId,
        received,
        totalChunks: s.totalChunks,
        percentComplete: percent,
        fileSize: s.fileSize,
        fileType: s.fileType,
        ageHours,
        // Crash-forensics correlation: which browser/tab abandoned the
        // session. Joins against the client black-box's
        // `upload.crash-detected` events via clientTabId.
        clientUserAgent: s.clientUserAgent,
        clientTabId: s.clientTabId,
      },
    });

    try {
      await tearDownSession(s.submissionId, s.uploadId);
      succeeded++;
    } catch (err) {
      // Log but don't fail the whole sweep — a stuck disk entry on one
      // session shouldn't prevent us from cleaning up the rest. The
      // next sweep will re-attempt (DB row is gone after tearDown's
      // deleteMany, so a previously-failed disk cleanup leaves a
      // staging dir orphan that an out-of-band cleanup catches).
      console.error(`[uploads.sweep] tearDownSession failed for ${s.uploadId}:`, err);
    }
  }

  console.info("[uploads.sweep] swept expired sessions", {
    found: expired.length,
    succeeded,
    failed: expired.length - succeeded,
  });

  return { swept: succeeded };
}
