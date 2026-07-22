import { withApiContext, policies } from "@/lib/api/with-api-context";
import prisma from "@/lib/db";
import { respond } from "@/lib/api/respond";
import { checkAvailabilityResponseSchema } from "@/lib/schemas/user";

export const GET = withApiContext(policies.admin, async ({ request }) => {
  const searchParams = request.nextUrl.searchParams;
  const username = searchParams.get("username")?.trim() || null;
  const email = searchParams.get("email")?.trim() || null;
  const initials = searchParams.get("initials")?.trim() || null;
  const excludeUserIdStr = searchParams.get("excludeUserId");
  const excludeUserId = excludeUserIdStr ? Number(excludeUserIdStr) : null;

  const result: Record<string, { available: boolean }> = {};

  // Each field query is independent — we run them in parallel so
  // the round-trip cost on the client stays flat regardless of how
  // many fields the caller is checking at once.
  const checks: Promise<void>[] = [];

  if (username) {
    checks.push(
      prisma.user
        .findFirst({
          where: {
            username: { equals: username, mode: "insensitive" },
            ...(excludeUserId ? { NOT: { id: excludeUserId } } : {}),
          },
          select: { id: true },
        })
        .then((row) => {
          result.username = { available: row === null };
        }),
    );
  }

  if (email) {
    checks.push(
      prisma.user
        .findFirst({
          where: {
            email: { equals: email, mode: "insensitive" },
            ...(excludeUserId ? { NOT: { id: excludeUserId } } : {}),
          },
          select: { id: true },
        })
        .then((row) => {
          result.email = { available: row === null };
        }),
    );
  }

  if (initials) {
    checks.push(
      prisma.user
        .findFirst({
          where: {
            initials: { equals: initials, mode: "insensitive" },
            ...(excludeUserId ? { NOT: { id: excludeUserId } } : {}),
          },
          select: { id: true },
        })
        .then((row) => {
          result.initials = { available: row === null };
        }),
    );
  }

  await Promise.all(checks);

  return respond(checkAvailabilityResponseSchema, result);
});
