import { z } from "zod";
import { notFound, zodError } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import prisma from "@/lib/db";
import { parseId } from "@/lib/validation";
import { resolveProperty } from "@/lib/submissions/entries/shared";
import { respond } from "@/lib/api/respond";
import { propertyResponseSchema, projectPropertiesResponseSchema } from "@/lib/schemas/project";

const PROPERTY_SELECT = {
  id: true,
  houseNumber: true,
  streetName: true,
  placeId: true,
  latitude: true,
  longitude: true,
} as const;

const bodySchema = z.object({
  houseNumber: z.string().min(1),
  streetName: z.string().min(1),
  placeId: z.string().nullable(),
  latitude: z.number(),
  longitude: z.number(),
});

/**
 * Every resolved Property in the project. Hydrates the client-side
 * project-property cache, which is the display source for propertyId-only
 * form state and the local-first address index that lets autocomplete answer
 * already-known addresses without a Google round-trip. Properties-per-project
 * is bounded (the distinct addresses of one inspection job — hundreds, not
 * millions), so a single unpaginated read is appropriate; revisit if a project
 * ever outgrows that.
 */
export const GET = withApiContext<{ id: string }>(policies.session, async ({ params }) => {
  const projectId = parseId(params.id);
  if (!projectId) return notFound("Project");

  const properties = await prisma.property.findMany({
    where: { projectId },
    select: PROPERTY_SELECT,
    orderBy: [{ streetName: "asc" }, { houseNumber: "asc" }],
  });

  return respond(projectPropertiesResponseSchema, properties);
});

export const POST = withApiContext<{ id: string }>(
  policies.session,
  async ({ request, params }) => {
    const projectId = parseId(params.id);
    if (!projectId) return notFound("Project");

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return zodError(parsed);

    const propertyId = await resolveProperty(prisma, projectId, parsed.data);
    const property = await prisma.property.findUniqueOrThrow({
      where: { id: propertyId },
      select: PROPERTY_SELECT,
    });

    return respond(propertyResponseSchema, property);
  },
);
