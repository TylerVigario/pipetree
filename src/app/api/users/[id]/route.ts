import { NextResponse } from "next/server";
import { APIError } from "better-auth/api";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { isAdmin } from "@/lib/auth/guards";
import { apiError, badRequest, conflict, notFound, zodError } from "@/lib/api-error";
import prisma from "@/lib/db";
import { auth } from "@/lib/auth/server";
import { parseId } from "@/lib/validation";
import { Prisma } from "@generated/prisma/client";
import { respond } from "@/lib/api/respond";
import { updateUserSchema, userResponseSelect, userResponseSchema } from "@/lib/schemas/user";

export const GET = withApiContext<{ id: string }>(policies.pmOnly, async ({ params }) => {
  const userId = parseId(params.id);

  if (!userId) return notFound("User");

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: userResponseSelect,
    });

    if (!user) {
      return notFound("User");
    }

    return respond(userResponseSchema, user);
  } catch (error) {
    console.error("Error fetching user:", error);
    return apiError(500, "Internal Error", "Failed to fetch user");
  }
});

// PM+ can edit; admin can additionally edit privileged fields (role,
// active) — gated in-handler by `isAdmin(ctx)`.
export const PATCH = withApiContext<{ id: string }>(
  policies.pmOnly,
  async ({ request, ctx, params }) => {
    const canEditPrivilegedFields = isAdmin(ctx);
    const userId = parseId(params.id);

    if (!userId) return notFound("User");

    try {
      const raw: unknown = await request.json().catch(() => null);
      const parsed = updateUserSchema.safeParse(raw);
      if (!parsed.success) return zodError(parsed);

      const { firstName, lastName, email, role, initials, truckId, notifyNewSubmissions, active } =
        parsed.data;

      const data: Record<string, unknown> = {};
      if (firstName !== undefined) data.firstName = firstName;
      if (lastName !== undefined) data.lastName = lastName;
      if (initials !== undefined) data.initials = initials;
      if (truckId !== undefined) data.truckId = truckId;
      if (email !== undefined) data.email = email;
      if (notifyNewSubmissions !== undefined) data.notifyNewSubmissions = notifyNewSubmissions;
      if (canEditPrivilegedFields && role !== undefined) data.role = role;
      if (canEditPrivilegedFields && active !== undefined) data.active = active;

      // Empty payload is a no-op — return current state rather than a no-op
      // roundtrip through the admin plugin. Read through the curated select:
      // the old `findUnique` with no select echoed the whole row (auth-plugin
      // fields included).
      if (Object.keys(data).length === 0) {
        const current = await prisma.user.findUnique({
          where: { id: userId },
          select: userResponseSelect,
        });
        if (!current) return notFound("User");
        return respond(userResponseSchema, current);
      }

      await auth.api.adminUpdateUser({
        body: { userId: String(userId), data },
        headers: request.headers,
      });

      // Re-read through the curated select rather than echoing better-auth's
      // `adminUpdateUser` return shape.
      const updated = await prisma.user.findUnique({
        where: { id: userId },
        select: userResponseSelect,
      });
      if (!updated) return notFound("User");
      return respond(userResponseSchema, updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const target = error.meta?.target;
        const fields: string[] = Array.isArray(target)
          ? target.filter((f): f is string => typeof f === "string")
          : typeof target === "string"
            ? [target]
            : [];
        let message = "Duplicate value — another user already has one of these fields.";
        if (fields.includes("username")) message = "That username is already taken.";
        else if (fields.includes("email")) message = "That email address is already in use.";
        else if (fields.includes("initials"))
          message = "Those initials are already in use by another user.";
        return conflict(message);
      }
      if (error instanceof APIError) {
        return apiError(
          Number(error.status) || 400,
          "API Error",
          error.body?.message ?? "Failed to update user",
        );
      }
      console.error("Error updating user:", error);
      return apiError(500, "Internal Error", "Failed to update user");
    }
  },
);

// Admin-only (`policies.admin` excludes service tokens): a leaked token
// must never be able to delete user accounts and lock everyone out.
export const DELETE = withApiContext<{ id: string }>(policies.admin, async ({ ctx, params }) => {
  const userId = parseId(params.id);

  if (!userId) return notFound("User");

  if (userId === ctx.userId) {
    return badRequest("Cannot delete your own account");
  }

  try {
    await prisma.user.delete({
      where: { id: userId },
    });

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") {
      return notFound("User");
    }
    console.error("Error deleting user:", error);
    return apiError(500, "Internal Error", "Failed to delete user");
  }
});
