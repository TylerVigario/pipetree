/**
 * Canonical "list submissions" query — the single source of truth for
 * the submission list, consumed by both entry points:
 *
 *   - the SSR dashboard page (`(dashboard)/submissions/page.tsx`), which
 *     renders server-side from Prisma directly, and
 *   - the API route (`GET /api/submissions`), for programmatic callers
 *     (the truck companion via service tokens).
 *
 * Before this, each re-implemented filtering / scoping / sort / pagination
 * and the two had diverged (different scope semantics, filter vocab, sort,
 * and pagination params). One query brain, two thin entry points.
 *
 * Scope is explicit rather than derived from a role here, because the two
 * entry points resolve identity differently (a session ctx vs the page's
 * session user vs a service token operating on behalf of a resolved
 * operator). Each caller maps its situation to a `SubmissionScope`:
 *
 *   - session PM+            → "all"          (authorized to see everything)
 *   - session operator       → { userId }     (own + collaborator)
 *   - service token          → { userId: <resolved operator> }
 *
 * The "all" case mirrors `submissionAccessFilter`'s PM branch; the
 * `{ userId }` case mirrors its owner-or-collaborator branch.
 */

import { Prisma } from "@generated/prisma/client";
import prisma from "@/lib/db";
import { SubmissionStatus } from "@/lib/enum-metadata";

/** Who the list is scoped to. `"all"` = no scope restriction (PM+). */
export type SubmissionScope = "all" | { userId: number };

export type SubmissionSort = "workDate" | "createdAt" | "status" | "draftsFirst";

export interface SubmissionListFilters {
  /** Specific status. Omit + `includeArchived: false` (default) ⇒ "active" (everything but archived). */
  status?: SubmissionStatus;
  /** When no specific `status`, whether to include archived. Default false. */
  includeArchived?: boolean;
  /** Exact project (canonical — the API / companion path). */
  projectId?: number;
  /** Case-insensitive project-name contains (the page's typeahead filter). */
  projectName?: string;
  /** Submissions owned by OR collaborated on by any of these operators. */
  operatorIds?: number[];
  dateFrom?: Date;
  dateTo?: Date;
}

export interface SubmissionListParams {
  filters?: SubmissionListFilters;
  /** Default `"workDate"` (newest first). `"draftsFirst"` is the dashboard ordering. */
  sort?: SubmissionSort;
  limit: number;
  offset: number;
}

/** Superset include both callers render from. */
export const submissionListInclude = {
  user: { select: { id: true, initials: true, firstName: true, lastName: true } },
  project: { select: { id: true, name: true } },
  truck: { select: { id: true, name: true, friendlyName: true } },
  _count: { select: { entries: true } },
} as const satisfies Prisma.SubmissionInclude;

export type SubmissionListItem = Prisma.SubmissionGetPayload<{
  include: typeof submissionListInclude;
}>;

const ORDER_BY: Record<SubmissionSort, Prisma.SubmissionOrderByWithRelationInput[]> = {
  workDate: [{ workDate: "desc" }, { createdAt: "desc" }],
  createdAt: [{ createdAt: "desc" }],
  status: [{ status: "asc" }],
  // Drafts float to top, then newest date — the dashboard's default.
  draftsFirst: [{ status: "asc" }, { workDate: "desc" }, { createdAt: "desc" }],
};

function scopeWhere(scope: SubmissionScope): Prisma.SubmissionWhereInput {
  if (scope === "all") return {};
  return {
    OR: [{ userId: scope.userId }, { collaborators: { some: { userId: scope.userId } } }],
  };
}

function buildWhere(
  scope: SubmissionScope,
  filters: SubmissionListFilters = {},
): Prisma.SubmissionWhereInput {
  const and: Prisma.SubmissionWhereInput[] = [scopeWhere(scope)];

  if (filters.status) {
    and.push({ status: filters.status });
  } else if (!filters.includeArchived) {
    and.push({ status: { not: SubmissionStatus.archived } });
  }

  if (filters.projectId) and.push({ projectId: filters.projectId });
  if (filters.projectName) {
    and.push({ project: { name: { contains: filters.projectName, mode: "insensitive" } } });
  }

  // Defined ⇒ filter, even when empty. An explicitly empty operator set
  // (e.g. an `operators=` selection that resolved to no users, or an
  // all-junk CSV) must match NOTHING — `{ in: [] }` does exactly that.
  // `undefined` is "no operator filter".
  if (filters.operatorIds !== undefined) {
    and.push({
      OR: [
        { userId: { in: filters.operatorIds } },
        { collaborators: { some: { userId: { in: filters.operatorIds } } } },
      ],
    });
  }

  if (filters.dateFrom || filters.dateTo) {
    and.push({
      workDate: {
        ...(filters.dateFrom && { gte: filters.dateFrom }),
        ...(filters.dateTo && { lte: filters.dateTo }),
      },
    });
  }

  return { AND: and };
}

export interface SubmissionListResult {
  data: SubmissionListItem[];
  total: number;
}

/** Run the canonical submission list. Returns the page of rows + the full
 *  matching count (for the `{ data, pagination }` envelope / page controls). */
export async function listSubmissions(
  scope: SubmissionScope,
  params: SubmissionListParams,
): Promise<SubmissionListResult> {
  const where = buildWhere(scope, params.filters);
  const [total, data] = await Promise.all([
    prisma.submission.count({ where }),
    prisma.submission.findMany({
      where,
      include: submissionListInclude,
      orderBy: ORDER_BY[params.sort ?? "workDate"],
      take: params.limit,
      skip: params.offset,
    }),
  ]);
  return { data, total };
}
