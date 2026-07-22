import prisma from "@/lib/db";
import { badRequest, notFound, zodError } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { parseId } from "@/lib/validation";
import { respond } from "@/lib/api/respond";
import { updateClientSchema, clientResponseSchema } from "@/lib/schemas/client";

export const PATCH = withApiContext<{ id: string }>(
  policies.pmOnly,
  async ({ request, params }) => {
    const clientId = parseId(params.id);
    if (!clientId) return notFound("Client");

    // Existence check up front so a missing client surfaces as a clean
    // 404 instead of riding the prisma.update P2025 → 500 path. Matches
    // the path-param 404 collapse — malformed id and missing row look
    // identical to the client.
    const client = await prisma.client.findUnique({ where: { id: clientId } });
    if (!client) return notFound("Client");

    const body: unknown = await request.json().catch(() => null);
    const result = updateClientSchema.safeParse(body);
    if (!result.success) return zodError(result);

    const { name } = result.data;

    // Check for duplicate
    const existing = await prisma.client.findFirst({
      where: { name, id: { not: clientId } },
    });
    if (existing) {
      return badRequest("A client with this name already exists");
    }

    const updated = await prisma.client.update({
      where: { id: clientId },
      data: { name },
    });

    return respond(clientResponseSchema, updated);
  },
);
