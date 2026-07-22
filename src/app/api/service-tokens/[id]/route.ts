import { withApiContext, policies } from "@/lib/api/with-api-context";
import { notFound } from "@/lib/api-error";
import prisma from "@/lib/db";
import { parseId } from "@/lib/validation";

export const DELETE = withApiContext<{ id: string }>(policies.admin, async ({ params }) => {
  const id = parseId(params.id);
  if (!id) return notFound("Service token");

  const token = await prisma.serviceToken.findUnique({ where: { id } });
  if (!token) return notFound("Service token");

  await prisma.serviceToken.update({
    where: { id },
    data: { active: false },
  });

  return new Response(null, { status: 204 });
});
