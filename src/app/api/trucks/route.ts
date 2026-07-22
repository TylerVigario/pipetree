import { withApiContext, policies } from "@/lib/api/with-api-context";
import { apiError, badRequest, zodError } from "@/lib/api-error";
import prisma from "@/lib/db";
import { revalidateTag } from "next/cache";
import { respond } from "@/lib/api/respond";
import {
  createTruckSchema,
  truckListResponseSchema,
  truckResponseSchema,
} from "@/lib/schemas/truck";

export const GET = withApiContext(policies.session, async () => {
  try {
    const trucks = await prisma.truck.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    });

    return respond(truckListResponseSchema, trucks);
  } catch (error) {
    console.error("Error fetching trucks:", error);
    return apiError(500, "Internal Error", "Failed to fetch trucks");
  }
});

export const POST = withApiContext(policies.admin, async ({ request }) => {
  const body: unknown = await request.json().catch(() => null);
  const result = createTruckSchema.safeParse(body);
  if (!result.success) return zodError(result);

  try {
    const { name, friendlyName, active } = result.data;

    // Check for duplicate truck name
    const existing = await prisma.truck.findUnique({
      where: { name },
    });

    if (existing) {
      return badRequest("A truck with this name already exists");
    }

    const truck = await prisma.truck.create({
      data: {
        name,
        friendlyName: friendlyName || null,
        active: active ?? true,
      },
    });

    // Invalidate truck cache (expire: 0 for immediate revalidation)
    revalidateTag("trucks", { expire: 0 });

    return respond(truckResponseSchema, truck, { status: 201 });
  } catch (error) {
    console.error("Error creating truck:", error);
    return apiError(500, "Internal Error", "Failed to create truck");
  }
});
