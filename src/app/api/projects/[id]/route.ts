import { apiError, badRequest, notFound, zodError } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import prisma from "@/lib/db";
import { revalidateTag } from "next/cache";
import { parseId } from "@/lib/validation";
import { shortenStreet } from "@/lib/address-utils";
import { respond } from "@/lib/api/respond";
import {
  updateProjectSchema,
  projectSummarySchema,
  projectResponseSchema,
} from "@/lib/schemas/project";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { EventAction, EventTargetType } from "@/lib/enum-metadata";
import { isPmPlus } from "@/lib/auth/guards";

export const GET = withApiContext<{ id: string }>(policies.session, async ({ params }) => {
  const projectId = parseId(params.id);

  if (!projectId) return notFound("Project");

  try {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        name: true,
        client: { select: { id: true, name: true } },
      },
    });

    if (!project) {
      return notFound("Project");
    }

    return respond(projectSummarySchema, project);
  } catch (error) {
    console.error("Error fetching project:", error);
    return apiError(500, "Internal Error", "Failed to fetch project");
  }
});

export const PATCH = withApiContext<{ id: string }>(
  // `session` admits any signed-in human (operator/manager/admin) but NOT
  // service tokens — the trust we're extending is to operators, not the truck
  // machine. The field/lock gate below scopes what a non-PM caller may change
  // (schema intent: "operators can update the location until PM+ locks it").
  // Safe to open now that project edits are audited (project_updated below).
  policies.session,
  async ({ request, ctx, params }) => {
    const projectId = parseId(params.id);

    if (!projectId) return notFound("Project");

    try {
      const raw: unknown = await request.json().catch(() => null);
      const result = updateProjectSchema.safeParse(raw);
      if (!result.success) return zodError(result);

      const body = result.data;

      // Check project exists (also the `before` snapshot for the audit event).
      const existing = await prisma.project.findUnique({
        where: { id: projectId },
      });

      if (!existing) {
        return notFound("Project");
      }

      // Field- + state-level authorization. PM+ may edit anything. A non-PM
      // caller (operator) may edit ONLY the location fields, and ONLY while
      // the location is unlocked — the lock toggle itself, plus name / client
      // / active, stay PM+. This is the "trust operators, PM+ verifies-and-
      // freezes" model the schema always intended.
      if (!isPmPlus(ctx)) {
        const touchesPmOnlyField =
          body.name !== undefined ||
          body.clientId !== undefined ||
          body.locationLocked !== undefined ||
          body.active !== undefined;
        if (touchesPmOnlyField) {
          return apiError(
            403,
            "Forbidden",
            "Only a manager or admin can change a project's name, client, lock, or active status.",
          );
        }
        if (existing.locationLocked) {
          return apiError(
            403,
            "Forbidden",
            "This project's location is locked. Ask a manager or admin to unlock it before editing.",
          );
        }
      }

      // Empty payload is a no-op — echo current state rather than run an
      // empty update, which would still emit a before==after
      // project_updated audit event and bust the projects cache.
      // Mirrors the users/[id] PATCH no-op. (Authz gates above still
      // apply — a locked-out operator gets 403, not a 200 echo.)
      if (Object.keys(body).length === 0) {
        return respond(projectResponseSchema, existing);
      }

      // If changing name, check for duplicates (only PM+ reaches here with a name).
      if (body.name && body.name !== existing.name) {
        const duplicate = await prisma.project.findUnique({
          where: { name: body.name },
        });

        if (duplicate) {
          return badRequest("A project with this name already exists");
        }
      }

      const eventContext = await currentContext(ctx, request);
      const project = await prisma.$transaction(async (tx) => {
        const updated = await tx.project.update({
          where: { id: projectId },
          data: {
            ...(body.name !== undefined && { name: body.name }),
            ...(body.clientId !== undefined &&
              body.clientId !== null && { client: { connect: { id: body.clientId } } }),
            ...(body.city !== undefined && { city: body.city }),
            ...(body.state !== undefined && { state: body.state }),
            ...(body.latitude !== undefined && { latitude: body.latitude }),
            ...(body.longitude !== undefined && { longitude: body.longitude }),
            ...(body.houseNumber !== undefined && { houseNumber: body.houseNumber || null }),
            ...(body.streetName !== undefined && {
              streetName: body.streetName ? shortenStreet(body.streetName) : null,
            }),
            ...(body.address !== undefined && { address: body.address }),
            ...(body.placeId !== undefined && { placeId: body.placeId }),
            ...(body.radius !== undefined && { radius: body.radius }),
            ...(body.locationLocked !== undefined && { locationLocked: body.locationLocked }),
            ...(body.active !== undefined && { active: body.active }),
          },
        });

        // Audit: who changed the project + before/after snapshots. Atomic with
        // the update via `client: tx`. This is the "verify" that licenses the
        // operator-edit access relaxed above.
        await recordEvent({
          client: tx,
          ...eventContext,
          action: EventAction.project_updated,
          target: { type: EventTargetType.project, id: projectId },
          payload: { before: existing, after: updated },
        });

        return updated;
      });

      // Invalidate projects cache
      revalidateTag("projects", { expire: 0 });

      return respond(projectResponseSchema, project);
    } catch (error) {
      console.error("Error updating project:", error);
      return apiError(500, "Internal Error", "Failed to update project");
    }
  },
);

export const DELETE = withApiContext<{ id: string }>(policies.admin, async ({ params }) => {
  const projectId = parseId(params.id);

  if (!projectId) return notFound("Project");

  try {
    // Check if project has any submissions
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: {
        _count: {
          select: { submissions: true },
        },
      },
    });

    if (!project) {
      return notFound("Project");
    }

    if (project._count.submissions > 0) {
      return badRequest("Cannot delete project with existing submissions. Deactivate it instead.");
    }

    await prisma.project.delete({
      where: { id: projectId },
    });

    // Invalidate projects cache
    revalidateTag("projects", { expire: 0 });

    return new Response(null, { status: 204 });
  } catch (error) {
    console.error("Error deleting project:", error);
    return apiError(500, "Internal Error", "Failed to delete project");
  }
});
