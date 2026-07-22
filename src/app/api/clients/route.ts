import prisma from "@/lib/db";
import { zodError } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { respond } from "@/lib/api/respond";
import {
  createClientSchema,
  clientListResponseSchema,
  clientResponseSchema,
} from "@/lib/schemas/client";

export const GET = withApiContext(policies.session, async ({ request }) => {
  const { searchParams } = request.nextUrl;
  const query = searchParams.get("q")?.trim();

  const clients = await prisma.client.findMany({
    where: query ? { name: { contains: query, mode: "insensitive" } } : undefined,
    orderBy: { name: "asc" },
    select: { id: true, name: true },
  });

  return respond(clientListResponseSchema, clients);
});

export const POST = withApiContext(policies.canSubmit, async ({ request }) => {
  const body: unknown = await request.json().catch(() => null);
  const result = createClientSchema.safeParse(body);
  if (!result.success) return zodError(result);

  const { name } = result.data;

  const existing = await prisma.client.findUnique({ where: { name } });
  if (existing) {
    return respond(clientResponseSchema, existing);
  }

  const client = await prisma.client.create({ data: { name } });
  return respond(clientResponseSchema, client, { status: 201 });
});
