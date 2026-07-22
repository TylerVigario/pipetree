/**
 * Submission list + create endpoint. A submission is one operator's
 * daily log for one project — has audit trail, attached files, and a
 * two-axis state model: `status` (draft → submitted → archived)
 * plus a separate `locked` boolean (gated on submitted). The list
 * endpoint supports filtering by status including archived.
 *
 * No dedicated spec for the top-level list/create surface today; a
 * submission-lifecycle spec is a tracked gap. See the lock/archive
 * route headers for the same note.
 */

import prisma from "@/lib/db";
import { resolveOperatorByInitials } from "@/lib/auth/api-auth";
import { isPmPlus } from "@/lib/auth/guards";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { apiError, badRequest, conflict, notFound, zodError } from "@/lib/api-error";
import { parseCalendarDate } from "@/lib/timezone";
import { parseId } from "@/lib/validation";
import { EventAction, EventTargetType, SubmissionStatus, UserRole } from "@/lib/enum-metadata";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { submissionHeaderInclude } from "@/lib/submissions/includes";
import {
  createSubmissionSchema,
  submissionHeaderResponseSchema,
  submissionListResponseSchema,
} from "@/lib/schemas/submission";
import { respond } from "@/lib/api/respond";
import { parsePagination, parseSort, paginated } from "@/lib/api/list-params";
import { listSubmissions, type SubmissionScope } from "@/lib/submissions/list-query";

export const GET = withApiContext(policies.authenticated, async ({ request, ctx }) => {
  const { searchParams } = request.nextUrl;

  // Scope is auth-driven (replaces the old always-personal scope, which
  // bypassed submissionAccessFilter and under-restricted PMs): a session
  // PM+ sees all, a session operator sees own + collaborator, and a
  // service token operates on behalf of the operator named by
  // operatorInitials.
  let scope: SubmissionScope;
  if (ctx.source === "service_token") {
    const initials = searchParams.get("operatorInitials");
    if (!initials) {
      return badRequest("operatorInitials query param required for service tokens");
    }
    const operatorId = await resolveOperatorByInitials(initials);
    if (!operatorId) return notFound("Operator");
    scope = { userId: operatorId };
  } else if (isPmPlus(ctx)) {
    scope = "all";
  } else {
    scope = { userId: ctx.userId! };
  }

  // Strict membership — an unrecognized value would otherwise reach Prisma
  // as `status: undefined` and surface as a 500 instead of a clean 400.
  const statusParam = searchParams.get("status");
  let status: SubmissionStatus | undefined;
  if (statusParam) {
    if (!(Object.values(SubmissionStatus) as string[]).includes(statusParam)) {
      return badRequest("Invalid status");
    }
    status = statusParam as SubmissionStatus;
  }

  const projectId = parseId(searchParams.get("projectId")) ?? undefined;

  // Date range — work-date (`@db.Date`) bounds, inclusive. Lenient on junk
  // (a presentation filter, not a resource id): unparseable input parses to
  // an Invalid Date, which would otherwise reach Prisma and throw — so drop
  // it to "no bound" rather than 500.
  const validDate = (raw: string | null, parse: (s: string) => Date): Date | undefined => {
    if (!raw) return undefined;
    const d = parse(raw);
    return Number.isNaN(d.getTime()) ? undefined : d;
  };
  // Calendar-day bounds against the `@db.Date` workDate column: a date `lte`
  // includes the whole day, so both ends use the same start-of-day parse (no
  // end-of-day timestamp, which would push `dateTo` into the next UTC day).
  const dateFrom = validDate(searchParams.get("dateFrom"), parseCalendarDate);
  const dateTo = validDate(searchParams.get("dateTo"), parseCalendarDate);

  // operatorIds — CSV of ints; submissions owned-by OR collaborated-on by any.
  // Lenient parse: keep the valid ids, drop junk (all-junk ⇒ no operator filter).
  const operatorIdsParam = searchParams.get("operatorIds");
  const operatorIds = operatorIdsParam
    ? operatorIdsParam
        .split(",")
        .map(Number)
        .filter((n) => Number.isInteger(n) && n > 0)
    : undefined;

  const { limit, offset } = parsePagination(searchParams);
  const { field } = parseSort(searchParams, ["workDate", "createdAt", "status"] as const, {
    field: "workDate",
    direction: "desc",
  });

  const { data, total } = await listSubmissions(scope, {
    filters: { status, projectId, dateFrom, dateTo, operatorIds },
    sort: field,
    limit,
    offset,
  });

  return respond(submissionListResponseSchema, paginated(data, { total, limit, offset }));
});

export const POST = withApiContext(policies.canSubmit, async ({ request, ctx }) => {
  const raw: unknown = await request.json().catch(() => null);
  const parsed = createSubmissionSchema.safeParse(raw);
  if (!parsed.success) return zodError(parsed);

  const body = parsed.data;

  // Resolve user
  let userId: number | null = ctx.userId;

  if (ctx.source === "service_token") {
    if (!body.operatorInitials) {
      return badRequest("operatorInitials required for service tokens");
    }
    userId = await resolveOperatorByInitials(body.operatorInitials);
    if (!userId) {
      return notFound("Operator");
    }
  }

  // PM+ can create submissions for other users
  if (body.userId && ctx.source === "session" && isPmPlus(ctx)) {
    userId = body.userId;
  }

  if (!body.workDate) {
    return badRequest("workDate is required");
  }

  // Resolve project
  let projectId = body.projectId;
  if (!projectId && body.projectName) {
    const project = await prisma.project.findUnique({
      where: { name: body.projectName },
    });
    if (!project) {
      return notFound("Project");
    }
    projectId = project.id;
  }
  if (!projectId) {
    return badRequest("projectId or projectName is required");
  }

  // Resolve truck — use provided, else user's default, else first active
  let truckId = body.truckId;
  if (!truckId) {
    const user = await prisma.user.findUnique({
      where: { id: userId! },
      select: { truckId: true },
    });
    truckId = user?.truckId ?? undefined;
  }
  if (!truckId) {
    const truck = await prisma.truck.findFirst({
      where: { active: true },
      orderBy: { name: "asc" },
    });
    if (!truck) {
      return apiError(500, "Internal Error", "No active trucks configured");
    }
    truckId = truck.id;
  }

  const workDate = parseCalendarDate(body.workDate);

  // Check for existing draft
  const existing = await prisma.submission.findUnique({
    where: {
      workDate_userId_projectId: {
        workDate,
        userId: userId!,
        projectId,
      },
    },
  });

  if (existing) {
    return conflict("A submission already exists for this date/operator/project");
  }

  // Collaborator validation — collaborators are operators
  // with edit access beyond the owner. Validate distinct, exclude
  // owner, all referenced ids must be active operator/manager/admin.
  // Empty list / omitted are equivalent (no collaborators).
  const collaboratorUserIds = body.collaboratorUserIds ?? [];
  if (collaboratorUserIds.length > 0) {
    const seen = new Set<number>();
    for (const collabId of collaboratorUserIds) {
      if (collabId === userId) {
        return badRequest("Owner cannot be added as a collaborator");
      }
      if (seen.has(collabId)) {
        return badRequest("Collaborator list contains duplicate ids");
      }
      seen.add(collabId);
    }
    const found = await prisma.user.findMany({
      where: {
        id: { in: collaboratorUserIds },
        active: true,
        role: { in: [UserRole.admin, UserRole.manager, UserRole.operator] },
      },
      select: { id: true },
    });
    if (found.length !== collaboratorUserIds.length) {
      return badRequest("One or more collaboratorUserIds do not match an active operator");
    }
  }

  const eventContext = await currentContext(ctx, request);
  const log = await prisma.$transaction(async (tx) => {
    // Bare create — the audit snapshot below is the relation-free row
    // (matching submission_updated's shape; joined relations would
    // bloat the JSONB payload with variable data), and the response
    // header is re-read at the end of the tx once collaborators exist.
    const created = await tx.submission.create({
      data: {
        workDate,
        userId: userId!,
        truckId,
        projectId,
        status: SubmissionStatus.draft,
      },
    });

    // Audit: submission creation was the one gap on the submission spine —
    // lifecycle/updates/collaborators were already recorded, creation wasn't.
    // `client: tx` keeps the Event atomic with the create.
    await recordEvent({
      client: tx,
      ...eventContext,
      action: EventAction.submission_created,
      target: { type: EventTargetType.submission, id: created.id },
      payload: { after: created },
    });

    if (collaboratorUserIds.length > 0) {
      await tx.submissionCollaborator.createMany({
        data: collaboratorUserIds.map((collabUserId) => ({
          submissionId: created.id,
          userId: collabUserId,
          // addedById tracks who initiated. For session callers it's
          // ctx.userId; for service-token callers there's no real
          // user actor, so fall back to the resolved operator
          // (`userId!` — who the submission "belongs to") to keep
          // the FK satisfied with a meaningful value.
          addedById: ctx.userId ?? userId!,
        })),
      });
    }

    // Auto-unarchive: if the project is archived, reactivate it.
    // Field activity overrides a PM's archive decision.
    await tx.project.updateMany({
      where: { id: projectId, active: false },
      data: { active: true },
    });

    // Response header re-read AFTER the collaborator writes so the 201
    // body reflects them (a header read taken from the bare create
    // would always show an empty collaborators array).
    return tx.submission.findUniqueOrThrow({
      where: { id: created.id },
      include: submissionHeaderInclude,
    });
  });

  return respond(submissionHeaderResponseSchema, log, { status: 201 });
});
