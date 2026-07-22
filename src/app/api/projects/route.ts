import { apiError, badRequest, zodError } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import prisma from "@/lib/db";
import { revalidateTag } from "next/cache";
import { shortenStreet } from "@/lib/address-utils";
import { respond } from "@/lib/api/respond";
import {
  createProjectSchema,
  projectListResponseSchema,
  projectResponseSchema,
} from "@/lib/schemas/project";
import { currentContext, recordEvent } from "@/lib/audit/record-event";
import { EventAction, EventTargetType } from "@/lib/enum-metadata";

export const GET = withApiContext(policies.session, async ({ request }) => {
  const searchParams = request.nextUrl.searchParams;
  const query = searchParams.get("q") || "";

  if (!query.trim()) {
    return respond(projectListResponseSchema, []);
  }

  const projects = await prisma.project.findMany({
    where: {
      name: { contains: query, mode: "insensitive" },
    },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
    take: 10,
  });

  return respond(projectListResponseSchema, projects);
});

export const POST = withApiContext(policies.canSubmit, async ({ request, ctx }) => {
  try {
    const raw: unknown = await request.json().catch(() => null);
    const result = createProjectSchema.safeParse(raw);
    if (!result.success) return zodError(result);

    const body = result.data;

    // Check for duplicate name
    const existing = await prisma.project.findUnique({
      where: { name: body.name },
    });

    if (existing) {
      return badRequest("A project with this name already exists");
    }

    const eventContext = await currentContext(ctx, request);
    const project = await prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          name: body.name,
          clientId: body.clientId,
          city: body.city,
          state: body.state,
          latitude: body.latitude,
          longitude: body.longitude,
          ...(body.radius !== undefined && { radius: body.radius }),
          ...(body.houseNumber !== undefined && { houseNumber: body.houseNumber || null }),
          ...(body.streetName !== undefined && {
            streetName: body.streetName ? shortenStreet(body.streetName) : null,
          }),
          ...(body.address && { address: body.address }),
          ...(body.placeId && { placeId: body.placeId }),
        },
      });

      // Audit: who created this project + the initial snapshot. `client: tx`
      // keeps the Event row atomic with the create — both commit or neither.
      await recordEvent({
        client: tx,
        ...eventContext,
        action: EventAction.project_created,
        target: { type: EventTargetType.project, id: created.id },
        payload: { after: created },
      });

      return created;
    });

    // Invalidate projects cache
    revalidateTag("projects", { expire: 0 });

    return respond(projectResponseSchema, project, { status: 201 });
  } catch (error) {
    console.error("Error creating project:", error);
    return apiError(500, "Internal Error", "Failed to create project");
  }
});
