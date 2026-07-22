import { unstable_cache } from "next/cache";
import { Prisma } from "@generated/prisma/client";
import prisma from "@/lib/db";
import { getDisplayName } from "@/lib/name-utils";
import { formatDate, parseLocalDate, parseLocalDateEnd } from "@/lib/timezone";
import {
  EntryTypeLabel,
  EventAction,
  EventActorSource,
  EventTargetType,
} from "@/lib/enum-metadata";
import { loadEntryLabels } from "@/lib/audit/entry-labels";
import { AuditClient, type AuditFeedRow } from "./audit-client";

interface PageProps {
  searchParams: Promise<{
    page?: string;
    actors?: string;
    from?: string;
    to?: string;
    q?: string;
    tab?: string;
  }>;
}

/** Page size and cap. Audit is an admin tool, not a hot path —
 *  capping at page 50 keeps the OFFSET cost bounded as the Event
 *  table grows. Past page 50, narrow with filters. */
const PAGE_SIZE = 100;
const MAX_PAGE = 50;

/** Free-text search is implemented as `payload::text ILIKE %q% OR
 *  actor name ILIKE %q%`, which can't be expressed as a Prisma typed
 *  filter — so the search runs as a raw query that returns matching
 *  IDs, then the typed page query narrows by `id IN (...)`. Cap the
 *  raw match list at the same total as the UI cap (5,000): a
 *  broader search just shows the most recent 5,000 matches, same
 *  as if pagination were truncated at page 50. Without this, a
 *  one-character search term could return tens of thousands of IDs
 *  before any other filter narrowed the set. */
const TEXT_MATCH_CAP = MAX_PAGE * PAGE_SIZE;

const TAB_VALUES = ["all", "entries", "submissions", "other"] as const;
type TargetTab = (typeof TAB_VALUES)[number];

function parseTab(value: string | undefined): TargetTab {
  return (TAB_VALUES as readonly string[]).includes(value ?? "") ? (value as TargetTab) : "all";
}

/** Distinct list of user IDs that have ever produced an Event. Drives
 *  the multi-actor filter pills. Cached for 5 minutes via Next's
 *  request-level cache: the roster only changes when a new user
 *  produces their first event, so the staleness window is fine for
 *  an admin filter — and avoids running a `DISTINCT actorUserId`
 *  scan on every pagination click. */
const getCachedDistinctActorIds = unstable_cache(
  async (): Promise<number[]> => {
    const rows = await prisma.event.findMany({
      where: { actorUserId: { not: null } },
      select: { actorUserId: true },
      distinct: ["actorUserId"],
    });
    return rows.map((r) => r.actorUserId).filter((id): id is number => id != null);
  },
  ["admin-audit-distinct-actor-ids"],
  { revalidate: 300 },
);

/** Map the URL `tab` param to a Prisma where filter on `targetType`.
 *  "entries" = submission_entry, "submissions" = submission, "other"
 *  = everything else (attachment, user, truck, project, ...). */
function targetTypeFilter(tab: TargetTab): Prisma.EventWhereInput | null {
  if (tab === "entries") return { targetType: EventTargetType.submission_entry };
  if (tab === "submissions") return { targetType: EventTargetType.submission };
  if (tab === "other") {
    return {
      targetType: {
        notIn: [EventTargetType.submission_entry, EventTargetType.submission],
      },
    };
  }
  return null;
}

/** Parse the actors URL param: csv of numeric user IDs plus optional
 *  literal "system" pseudo-actor. Returns `null` when no filter (all
 *  actors flow through); returns a where fragment otherwise. */
function actorFilter(raw: string | undefined): Prisma.EventWhereInput | null {
  if (!raw) return null;
  const parts = raw.split(",").filter(Boolean);
  const ids: number[] = [];
  let includeSystem = false;
  for (const p of parts) {
    if (p === "system") {
      includeSystem = true;
    } else {
      const n = parseInt(p, 10);
      if (Number.isFinite(n)) ids.push(n);
    }
  }
  if (ids.length === 0 && !includeSystem) return null;
  const clauses: Prisma.EventWhereInput[] = [];
  if (ids.length > 0) clauses.push({ actorUserId: { in: ids } });
  if (includeSystem) clauses.push({ actorSource: EventActorSource.system });
  return clauses.length === 1 ? clauses[0] : { OR: clauses };
}

export default async function AuditPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const page = Math.max(1, Math.min(MAX_PAGE, parseInt(params.page ?? "1", 10) || 1));
  const tab = parseTab(params.tab);
  const from = params.from ? parseLocalDate(params.from) : null;
  const to = params.to ? parseLocalDateEnd(params.to) : null;
  const q = params.q?.trim() ?? "";

  // Free-text search across the JSONB payload, OR'd against actor name
  // fields so "find everything Jane did" works even when her name isn't
  // in any payload. Filters that can be expressed in SQL are pushed
  // into the raw query so the recordedAt index does the heavy lifting
  // on a growing table — ILIKE only runs against the already-narrowed
  // slice. Capped at TEXT_MATCH_CAP so a one-character search can't
  // return tens of thousands of IDs back into the typed query's
  // `id: { in: [...] }` list.
  let textMatchedIds: string[] | null = null;
  if (q.length > 0) {
    const pattern = `%${q}%`;
    const matched = await prisma.$queryRaw<{ id: string }[]>`
      SELECT e."id" FROM "Event" e
      LEFT JOIN "User" u ON u."id" = e."actorUserId"
      WHERE (
              e."payload"::text ILIKE ${pattern}
           OR u."firstName" ILIKE ${pattern}
           OR u."lastName" ILIKE ${pattern}
           OR u."initials" ILIKE ${pattern}
            )
        ${from ? Prisma.sql`AND e."recordedAt" >= ${from}` : Prisma.empty}
        ${to ? Prisma.sql`AND e."recordedAt" <= ${to}` : Prisma.empty}
      ORDER BY e."recordedAt" DESC
      LIMIT ${TEXT_MATCH_CAP}
    `;
    textMatchedIds = matched.map((r) => r.id);
  }

  const baseWhere: Prisma.EventWhereInput = {
    ...(from || to ? { recordedAt: { ...(from && { gte: from }), ...(to && { lte: to }) } } : {}),
    ...(actorFilter(params.actors) ?? {}),
    ...(targetTypeFilter(tab) ?? {}),
    ...(textMatchedIds && { id: { in: textMatchedIds } }),
  };

  // Short-circuit when the text filter matched zero events. Prisma's
  // `id: { in: [] }` matches nothing, but explicit short-circuit is
  // cheaper and skips the count round-trip.
  const noMatches = textMatchedIds !== null && textMatchedIds.length === 0;
  let totalCount = 0;
  let events: Awaited<ReturnType<typeof prisma.event.findMany>> = [];
  if (!noMatches) {
    [totalCount, events] = await Promise.all([
      prisma.event.count({ where: baseWhere }),
      prisma.event.findMany({
        where: baseWhere,
        orderBy: { recordedAt: "desc" },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
    ]);
  }

  const totalPages = Math.max(1, Math.min(MAX_PAGE, Math.ceil(totalCount / PAGE_SIZE)));

  // Resolve target context the same shape as before — entry rows for
  // submission_entry targets, submission rows for submission targets.
  const entryTargetIds = events
    .filter((e) => e.targetType === EventTargetType.submission_entry)
    .map((e) => e.targetId);
  const submissionTargetIds = events
    .filter((e) => e.targetType === EventTargetType.submission)
    .map((e) => e.targetId);

  const distinctActorIds = await getCachedDistinctActorIds();

  // Collaborator events carry a full SubmissionCollaborator row at
  // `payload.after` (added) / `payload.before` (removed) per the
  // canonical audit-event shape. The snapshot renderer skips
  // `addedById` (actor-mirror), so the only payload-side userId
  // we need to resolve is the added/removed operator.
  const payloadUserIds: number[] = [];
  for (const e of events) {
    let snapshot: { userId?: unknown } | null | undefined;
    if (e.action === EventAction.submission_collaborator_added) {
      snapshot = (e.payload as { after?: { userId?: unknown } } | null)?.after;
    } else if (e.action === EventAction.submission_collaborator_removed) {
      snapshot = (e.payload as { before?: { userId?: unknown } } | null)?.before;
    } else {
      continue;
    }
    if (snapshot && typeof snapshot.userId === "number") payloadUserIds.push(snapshot.userId);
  }

  const [entries, submissions, projects, trucks, allActorUsers, pageActorUsers] = await Promise.all(
    [
      entryTargetIds.length === 0
        ? []
        : prisma.submissionEntry.findMany({
            where: { id: { in: entryTargetIds } },
            select: { id: true, entryType: true, submissionId: true },
          }),
      submissionTargetIds.length === 0
        ? []
        : prisma.submission.findMany({
            where: { id: { in: submissionTargetIds } },
            select: { id: true, project: { select: { name: true } } },
          }),
      prisma.project.findMany({ select: { id: true, name: true } }),
      prisma.truck.findMany({ select: { id: true, name: true } }),
      distinctActorIds.length === 0
        ? []
        : prisma.user.findMany({
            where: { id: { in: distinctActorIds } },
            select: { id: true, initials: true, firstName: true, lastName: true },
            orderBy: { initials: "asc" },
          }),
      // Per-page actor users for `actorName` resolution. Subset of
      // distinct actor IDs that appear on this page — but include
      // any extras here for safety (event payloads sometimes
      // reference users beyond the actor).
      prisma.user.findMany({
        where: {
          id: {
            in: Array.from(
              new Set([
                ...events.map((e) => e.actorUserId).filter((id): id is number => id != null),
                ...distinctActorIds,
                ...payloadUserIds,
              ]),
            ),
          },
        },
        select: { id: true, initials: true, firstName: true, lastName: true },
      }),
    ],
  );

  const lookups = {
    projects: Object.fromEntries(projects.map((p) => [p.id, p.name])),
    trucks: Object.fromEntries(trucks.map((t) => [t.id, t.name])),
    users: Object.fromEntries(pageActorUsers.map((u) => [u.id, getDisplayName(u)])),
  };

  const actorById = new Map(pageActorUsers.map((u) => [u.id, u]));
  const entryById = new Map(entries.map((e) => [e.id, e]));
  const submissionById = new Map(submissions.map((s) => [s.id, s]));

  const entryLabelById = await loadEntryLabels(
    entries.map((e) => ({ id: e.id, entryType: e.entryType })),
  );

  const rows: AuditFeedRow[] = events.map((e) => {
    const entry =
      e.targetType === EventTargetType.submission_entry ? entryById.get(e.targetId) : null;
    const submission =
      e.targetType === EventTargetType.submission ? submissionById.get(e.targetId) : null;

    // Actor display — same rule as PR A's audit page. system actor →
    // "System / SYS"; non-system with user → real name + initials;
    // non-system with user gone → "Deleted user #<id> / DEL"; null →
    // "Unknown / ?".
    let actorName: string;
    let actorInitials: string;
    if (e.actorSource === EventActorSource.system) {
      actorName = "System";
      actorInitials = "SYS";
    } else if (e.actorUserId != null) {
      const actor = actorById.get(e.actorUserId);
      actorName = actor ? getDisplayName(actor) : `Deleted user #${e.actorUserId}`;
      actorInitials = actor?.initials ?? "DEL";
    } else {
      actorName = "Unknown";
      actorInitials = "?";
    }

    return {
      id: e.id,
      action: e.action,
      targetType: e.targetType,
      targetId: e.targetId,
      actorSource: e.actorSource,
      payload: e.payload,
      recordedAt: formatDate(e.recordedAt, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
      timestamp: e.recordedAt.getTime(),
      actorName,
      actorInitials,
      entryType: entry?.entryType ?? null,
      entryLabel: entry ? (entryLabelById.get(entry.id) ?? EntryTypeLabel[entry.entryType]) : null,
      entrySubmissionId: entry?.submissionId ?? null,
      submissionProjectName: submission?.project.name ?? null,
    };
  });

  const actors = allActorUsers.map((u) => ({
    id: u.id,
    initials: u.initials,
    name: getDisplayName(u),
  }));

  return (
    <AuditClient
      rows={rows}
      lookups={lookups}
      actors={actors}
      totalCount={totalCount}
      page={page}
      pageSize={PAGE_SIZE}
      totalPages={totalPages}
      maxPage={MAX_PAGE}
    />
  );
}
