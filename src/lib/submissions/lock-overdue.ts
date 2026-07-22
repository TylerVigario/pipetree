/**
 * Lock submitted submissions that have been sitting unlocked past the
 * cutoff window. Invoked by the `submissions:lock-overdue` CLI
 * subcommand, scheduled hourly by the shipped systemd timer.
 *
 * Audited as a system actor (`actorSource = system`, null
 * actorUserId) — there is no human actor; the audit history view
 * renders these rows as "System". The action is
 * `EventAction.submission_locked` (same as a manual lock); the
 * actorSource carries the "auto vs manual" signal.
 *
 * Idempotent: candidates are gated on `locked: false`, so re-runs over
 * the same window have nothing to do.
 */

import prisma from "@/lib/db";
import { EventAction, EventTargetType, SubmissionStatus } from "@/lib/enum-metadata";
import { recordEvent, systemContext } from "@/lib/audit/record-event";

const CUTOFF_HOURS = 12;

export async function lockOverdueSubmissions(): Promise<{ locked: number; ids: number[] }> {
  const cutoff = new Date(Date.now() - CUTOFF_HOURS * 60 * 60 * 1000);

  // Resolve candidates first. Event has no FK back to Submission, so
  // the "last unlock" lookup is a separate query (the legacy
  // `auditLog` relation used a nested select; Event uses a polymorphic
  // targetId so the relation doesn't exist).
  const candidates = await prisma.submission.findMany({
    where: { status: SubmissionStatus.submitted, locked: false },
    select: { id: true },
  });
  if (candidates.length === 0) return { locked: 0, ids: [] };

  const candidateIds = candidates.map((c) => c.id);

  // Inverted query: instead of "find latest unlock per candidate and
  // compare to cutoff", fetch ONLY unlocks newer than cutoff — any
  // such unlock means the submission is NOT overdue (it was unlocked
  // recently enough to grant another window). Candidates with no
  // recent-enough unlock are overdue (either never unlocked, or last
  // unlocked before the cutoff).
  //
  // Bounded by `recordedAt >= cutoff` so the query stays O(recent
  // unlocks) instead of O(all historical unlocks per candidate).
  const recentUnlocks = await prisma.event.findMany({
    where: {
      targetType: EventTargetType.submission,
      targetId: { in: candidateIds },
      action: EventAction.submission_unlocked,
      recordedAt: { gte: cutoff },
    },
    select: { targetId: true },
  });
  const recentlyUnlockedIds = new Set(recentUnlocks.map((e) => e.targetId));

  const overdue = candidates.filter((c) => !recentlyUnlockedIds.has(c.id));

  if (overdue.length === 0) {
    return { locked: 0, ids: [] };
  }

  const ids = overdue.map((c) => c.id);

  await prisma.$transaction(async (tx) => {
    await tx.submission.updateMany({
      where: { id: { in: ids } },
      data: { locked: true },
    });

    for (const submissionId of ids) {
      await recordEvent({
        client: tx,
        action: EventAction.submission_locked,
        target: { type: EventTargetType.submission, id: submissionId },
        payload: {},
        ...systemContext(),
      });
    }
  });

  return { locked: ids.length, ids };
}
