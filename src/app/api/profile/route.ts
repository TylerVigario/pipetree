import { APIError } from "better-auth/api";
import { apiError, badRequest, forbidden, notFound, zodError } from "@/lib/api-error";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { auth } from "@/lib/auth/server";
import prisma from "@/lib/db";
import { validatePassword } from "@/lib/auth/password";
import { respond } from "@/lib/api/respond";
import { updateProfileSchema, profileResponseSchema, profileSelect } from "@/lib/schemas/profile";

export const GET = withApiContext(policies.session, async ({ ctx }) => {
  // Profile requires a real session user with a userId (policies.session
  // already excludes service tokens).
  if (ctx.userId === null) return forbidden();
  const userId = ctx.userId;

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: profileSelect,
    });

    if (!user) {
      return notFound("User");
    }

    return respond(profileResponseSchema, user);
  } catch (error) {
    console.error("Error fetching profile:", error);
    return apiError(500, "Internal Error", "Failed to fetch profile");
  }
});

export const PATCH = withApiContext(policies.session, async ({ request, ctx }) => {
  // Profile requires a real session user with a userId (policies.session
  // already excludes service tokens).
  if (ctx.userId === null) return forbidden();

  try {
    const body: unknown = await request.json().catch(() => null);
    const parsed = updateProfileSchema.safeParse(body);
    if (!parsed.success) return zodError(parsed);

    const {
      firstName,
      lastName,
      initials,
      truckId,
      notifyNewSubmissions,
      notifyReminders,
      currentPassword,
      newPassword,
    } = parsed.data;

    const data: Record<string, unknown> = {};
    if (firstName !== undefined) data.firstName = firstName;
    if (lastName !== undefined) data.lastName = lastName;
    if (initials !== undefined) data.initials = initials;
    if (truckId !== undefined) data.truckId = truckId;
    if (notifyNewSubmissions !== undefined) data.notifyNewSubmissions = notifyNewSubmissions;
    if (notifyReminders !== undefined) data.notifyReminders = notifyReminders;

    // Skip the updateUser round-trip entirely if the payload is
    // password-only — saves one write and avoids better-auth
    // emitting an empty-data hook.
    if (Object.keys(data).length > 0) {
      await auth.api.updateUser({
        body: data,
        headers: request.headers,
      });
    }

    // Password change is a separate endpoint — `auth.api.changePassword`
    // verifies the current password against the credential account and
    // writes the new hash. Better-auth throws APIError on mismatch which
    // we surface as a 400.
    if (newPassword) {
      if (!currentPassword) {
        return badRequest("Current password is required to set a new password");
      }
      const passwordCheck = validatePassword(newPassword);
      if (!passwordCheck.valid) {
        return badRequest(passwordCheck.error!);
      }
      await auth.api.changePassword({
        body: {
          currentPassword,
          newPassword,
          revokeOtherSessions: true,
        },
        headers: request.headers,
      });
    }

    // Read back the updated profile for the response. better-auth's
    // updateUser return type only surfaces better-auth-known fields;
    // we want our full shape (role, initials, notify prefs).
    const updatedUser = await prisma.user.findUnique({
      where: { id: ctx.userId },
      select: profileSelect,
    });
    // Session was valid at the start of the request, but the row
    // could have been deleted in the gap (admin action mid-edit).
    // Surface as 404 rather than returning JSON null, which the
    // client can't usefully distinguish from "data is empty".
    if (!updatedUser) return notFound("User");

    return respond(profileResponseSchema, updatedUser);
  } catch (error) {
    if (error instanceof APIError) {
      return apiError(
        Number(error.status) || 400,
        "API Error",
        error.body?.message ?? "Failed to update profile",
      );
    }
    console.error("Error updating profile:", error);
    return apiError(500, "Internal Error", "Failed to update profile");
  }
});
