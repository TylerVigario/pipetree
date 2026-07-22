import { NextResponse } from "next/server";
import { forbidden, notFound } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import prisma from "@/lib/db";

export const DELETE = withApiContext<{ id: string }>(policies.session, async ({ ctx, params }) => {
  // Session operations require a real session user with a userId
  // (policies.session already excludes service tokens).
  if (ctx.userId === null) return forbidden();

  const sessionId = Number(params.id);
  if (!sessionId) return notFound("Session");

  // Ownership-scoped delete. `deleteMany` with a where that includes
  // both id + userId means a non-owner's DELETE just deletes zero
  // rows and returns 404 — no existence leak, no 403-vs-404 oracle.
  const result = await prisma.session.deleteMany({
    where: { id: sessionId, userId: ctx.userId },
  });

  if (result.count === 0) {
    return notFound("Session");
  }

  return new NextResponse(null, { status: 204 });
});
