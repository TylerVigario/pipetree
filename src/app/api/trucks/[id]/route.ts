import { withApiContext, policies } from "@/lib/api/with-api-context";
import { apiError, badRequest, notFound, zodError } from "@/lib/api-error";
import prisma from "@/lib/db";
import { revalidateTag } from "next/cache";
import { parseId } from "@/lib/validation";
import { respond } from "@/lib/api/respond";
import { updateTruckSchema, truckResponseSchema } from "@/lib/schemas/truck";

export const GET = withApiContext<{ id: string }>(policies.session, async ({ params }) => {
  const truckId = parseId(params.id);

  if (!truckId) return notFound("Truck");

  try {
    // Full row (the contract's canonical truck shape) — the same shape
    // POST / PATCH return, rather than a narrower hand-picked select.
    const truck = await prisma.truck.findUnique({
      where: { id: truckId },
    });

    if (!truck) {
      return notFound("Truck");
    }

    return respond(truckResponseSchema, truck);
  } catch (error) {
    console.error("Error fetching truck:", error);
    return apiError(500, "Internal Error", "Failed to fetch truck");
  }
});

export const PATCH = withApiContext<{ id: string }>(policies.admin, async ({ request, params }) => {
  const truckId = parseId(params.id);

  if (!truckId) return notFound("Truck");

  const body: unknown = await request.json().catch(() => null);
  const result = updateTruckSchema.safeParse(body);
  if (!result.success) return zodError(result);

  try {
    const { name, friendlyName, active } = result.data;

    // Check truck exists
    const existing = await prisma.truck.findUnique({
      where: { id: truckId },
    });

    if (!existing) {
      return notFound("Truck");
    }

    // If changing name, check for duplicates
    if (name && name !== existing.name) {
      const duplicate = await prisma.truck.findUnique({
        where: { name },
      });

      if (duplicate) {
        return badRequest("A truck with this name already exists");
      }
    }

    // If deactivating, also clear truckId from users who had this truck assigned
    // (submissions keep their truckId for historical accuracy)
    const isDeactivating = active === false && existing.active === true;

    const truck = await prisma.truck.update({
      where: { id: truckId },
      data: {
        ...(name !== undefined && { name }),
        ...(friendlyName !== undefined && { friendlyName: friendlyName || null }),
        ...(active !== undefined && { active }),
      },
    });

    if (isDeactivating) {
      // Clear default truck assignment from all users with this truck
      await prisma.user.updateMany({
        where: { truckId },
        data: { truckId: null },
      });
    }

    // Invalidate truck cache (expire: 0 for immediate revalidation)
    revalidateTag("trucks", { expire: 0 });

    return respond(truckResponseSchema, truck);
  } catch (error) {
    console.error("Error updating truck:", error);
    return apiError(500, "Internal Error", "Failed to update truck");
  }
});

export const DELETE = withApiContext<{ id: string }>(policies.admin, async ({ params }) => {
  const truckId = parseId(params.id);

  if (!truckId) return notFound("Truck");

  try {
    // Check if truck has any submissions
    const truck = await prisma.truck.findUnique({
      where: { id: truckId },
      include: {
        _count: {
          select: { submissions: true },
        },
      },
    });

    if (!truck) {
      return notFound("Truck");
    }

    if (truck._count.submissions > 0) {
      return badRequest("Cannot delete truck with existing submissions. Deactivate it instead.");
    }

    await prisma.truck.delete({
      where: { id: truckId },
    });

    // Invalidate truck cache (expire: 0 for immediate revalidation)
    revalidateTag("trucks", { expire: 0 });

    return new Response(null, { status: 204 });
  } catch (error) {
    console.error("Error deleting truck:", error);
    return apiError(500, "Internal Error", "Failed to delete truck");
  }
});
