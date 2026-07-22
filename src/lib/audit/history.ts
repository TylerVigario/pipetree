/**
 * Per-submission audit history reader. Queries `Event` for both
 * submission-scope and submission_entry-scope rows targeting the
 * given submission and merges them into a single timeline.
 *
 * Returns events newest-first, capped at HISTORY_LIMIT. The cap
 * exists because the per-submission audit timeline lives in the
 * sidebar of the submission detail page and the UI doesn't paginate
 * — anything beyond the cap is invisible to the operator/PM.
 */

import prisma from "@/lib/db";
import {
  EventAction,
  EventActorSource,
  EventTargetType,
  type EntryType,
} from "@/lib/enum-metadata";

const HISTORY_LIMIT = 100;

export interface SubmissionEventRow {
  /** TypeID-prefixed `evt_...`. K-sortable. */
  id: string;
  action: EventAction;
  payload: unknown;
  recordedAt: Date;
  /** Display initials for the actor. "SYS" when system-source. */
  actorInitials: string;
  /** Resolved display name. "System" for system-source. */
  actorName: string;
  /** Entry context — populated when targetType === submission_entry
   *  AND the entry row still exists. Reads use a LEFT JOIN; deleted
   *  entries don't surface entry context, which is fine since the
   *  `*_deleted` payload carries the snapshot. */
  entry: { id: number; entryType: EntryType } | null;
}

/**
 * Fetch all Event rows scoped to a single submission, newest first.
 * "Scoped to a submission" means either:
 *   - `targetType = submission AND targetId = submissionId`, OR
 *   - `targetType = submission_entry AND targetId ∈ entries of submissionId`
 *
 * The two-clause `OR` is expressed as two queries merged in code,
 * since the cross-table predicate isn't expressible as a single
 * indexed scan on `(targetType, targetId, recordedAt)`. Each side
 * uses the per-table index and takes HISTORY_LIMIT — the merge has
 * headroom so a dense entry stream doesn't crowd out submission-
 * scope events.
 */
export async function getSubmissionEventHistory(
  submissionId: number,
): Promise<SubmissionEventRow[]> {
  // 1. Resolve the entry ids belonging to this submission. Audit rows
  //    target the entry by id directly (no FK), so we need this list
  //    to filter the entry-scope Event rows.
  const entries = await prisma.submissionEntry.findMany({
    where: { submissionId },
    select: { id: true, entryType: true },
  });
  const entryIdToType = new Map(entries.map((e) => [e.id, e.entryType]));
  const entryIds = entries.map((e) => e.id);

  // 2. Two parallel Event queries — submission-scope + entry-scope —
  //    each using the per-target-type index.
  const [submissionEvents, entryEvents] = await Promise.all([
    prisma.event.findMany({
      where: { targetType: EventTargetType.submission, targetId: submissionId },
      orderBy: { recordedAt: "desc" },
      take: HISTORY_LIMIT,
    }),
    entryIds.length === 0
      ? Promise.resolve([])
      : prisma.event.findMany({
          where: { targetType: EventTargetType.submission_entry, targetId: { in: entryIds } },
          orderBy: { recordedAt: "desc" },
          take: HISTORY_LIMIT,
        }),
  ]);

  // 3. Resolve actor display info in one batch lookup. The audit
  //    contract is "actor identity resolves at read time" (per
  //    audit.md "No render-time denormalization") — actorUserId is
  //    a plain integer, no FK, so we look up active users by id.
  const actorIds = new Set<number>();
  for (const e of submissionEvents) if (e.actorUserId != null) actorIds.add(e.actorUserId);
  for (const e of entryEvents) if (e.actorUserId != null) actorIds.add(e.actorUserId);
  const actors =
    actorIds.size === 0
      ? []
      : await prisma.user.findMany({
          where: { id: { in: [...actorIds] } },
          select: { id: true, initials: true, firstName: true, lastName: true },
        });
  const actorById = new Map(
    actors.map((u) => [
      u.id,
      { initials: u.initials, name: `${u.firstName} ${u.lastName}`.trim() },
    ]),
  );

  const rowFor = (e: (typeof submissionEvents)[number]): SubmissionEventRow => {
    // Decide actor display per audit.md "No render-time denormalization":
    //   - actorSource === system: "System" / "SYS"
    //   - actorUserId present + user found: real name + initials
    //   - actorUserId present + user gone (Event has no FK, users can
    //     be deleted): "Deleted user #<id>" / "DEL" — id stays visible
    //     for forensics rather than falsely attributing the action to
    //     "System".
    let actorInitials: string;
    let actorName: string;
    if (e.actorSource === EventActorSource.system) {
      actorInitials = "SYS";
      actorName = "System";
    } else if (e.actorUserId != null) {
      const actor = actorById.get(e.actorUserId);
      actorInitials = actor?.initials ?? "DEL";
      actorName = actor?.name ?? `Deleted user #${e.actorUserId}`;
    } else {
      // session / service_token actor with null actorUserId — shouldn't
      // happen per the writer contract but guard defensively.
      actorInitials = "?";
      actorName = "Unknown";
    }
    const entryId = e.targetType === EventTargetType.submission_entry ? e.targetId : null;
    const entryType = entryId != null ? entryIdToType.get(entryId) : undefined;
    return {
      id: e.id,
      action: e.action,
      payload: e.payload,
      recordedAt: e.recordedAt,
      actorInitials,
      actorName,
      entry: entryId != null && entryType != null ? { id: entryId, entryType } : null,
    };
  };

  // 4. Merge + sort + cap. Sort by recordedAt DESC (rather than
  //    relying on per-query ordering) so the merge respects the
  //    canonical timeline regardless of how dense each stream is.
  const merged = [...submissionEvents.map(rowFor), ...entryEvents.map(rowFor)];
  merged.sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime());
  return merged.slice(0, HISTORY_LIMIT);
}
