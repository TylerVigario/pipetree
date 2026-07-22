import { APIError } from "better-auth/api";
import { Prisma } from "@generated/prisma/client";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { UserRole } from "@/lib/enum-metadata";
import { apiError, conflict, zodError } from "@/lib/api-error";
import prisma from "@/lib/db";
import { auth } from "@/lib/auth/server";
import { respond } from "@/lib/api/respond";
import {
  createUserSchema,
  userResponseSelect,
  userResponseSchema,
  userListResponseSchema,
} from "@/lib/schemas/user";
import { computeInitials, getDisplayName } from "@/lib/name-utils";
import { generateRawToken, hashToken, buildIdentifier, tokenExpiry } from "@/lib/auth/invite-token";
import { sendInviteEmail } from "@/lib/email/mailer";

/**
 * Map Prisma's P2002 unique-constraint violation to a human-readable
 * message identifying which field collided. Used by both POST and
 * PUT paths so a duplicate username / email / initials failure
 * returns an actionable 4xx instead of a bare 500 stack trace.
 */
function uniqueConstraintMessage(error: Prisma.PrismaClientKnownRequestError): string {
  const target = error.meta?.target;
  const fields: string[] = Array.isArray(target)
    ? target.filter((f): f is string => typeof f === "string")
    : typeof target === "string"
      ? [target]
      : [];
  if (fields.includes("username")) return "That username is already taken.";
  if (fields.includes("email")) return "That email address is already in use.";
  if (fields.includes("initials")) return "Those initials are already in use by another user.";
  // Fallback: surface the raw field names instead of a vague
  // "one of these" so the admin isn't left guessing which input
  // to change. Covers the case of a multi-column unique index or
  // a new @unique field added without a matching branch above.
  if (fields.length > 0) {
    return `Duplicate value in: ${fields.join(", ")}`;
  }
  return "Duplicate value — a unique field collided with an existing user.";
}

export const GET = withApiContext(policies.pmOnly, async () => {
  try {
    const users = await prisma.user.findMany({
      orderBy: [{ active: "desc" }, { lastName: "asc" }, { firstName: "asc" }],
      select: userResponseSelect,
    });

    return respond(userListResponseSchema, users);
  } catch (error) {
    console.error("Error fetching users:", error);
    return apiError(500, "Internal Error", "Failed to fetch users");
  }
});

export const POST = withApiContext(policies.admin, async ({ request }) => {
  try {
    const body: unknown = await request.json().catch(() => null);
    const parsed = createUserSchema.safeParse(body);
    if (!parsed.success) return zodError(parsed);

    const { username, firstName, lastName, email, role, initials, truckId, notifyNewSubmissions } =
      parsed.data;

    const derivedInitials = initials || computeInitials({ firstName, lastName });
    const displayName = getDisplayName({ firstName, lastName });
    const userRole = role || UserRole.operator;

    // We need a password to hand to better-auth's createUser because
    // the admin plugin insists on writing a credential Account row
    // alongside the User row — it doesn't support "create user with
    // no password yet". Workaround: create with a cryptographically
    // random password the caller never sees, then overwrite it at
    // invite-accept time via setUserPassword. The intermediate
    // password is never exposed over any channel, so it functions
    // as "no usable password until the invitee sets one themselves".
    const placeholderPassword = generateRawToken();

    const result = await auth.api.createUser({
      body: {
        email,
        password: placeholderPassword,
        name: displayName,
        role: userRole,
        data: {
          username,
          firstName,
          lastName,
          initials: derivedInitials,
          truckId: truckId ?? null,
          notifyNewSubmissions: notifyNewSubmissions ?? true,
          notifyReminders: true,
          // Inactive until invite acceptance flips it. The login
          // rate limiter + our own active-check in getSessionUser
          // mean a forgotten/abandoned invite can never be used to
          // sign in even if somehow the placeholder password leaked.
          active: false,
        },
      },
    });

    const newUserId = Number(result.user.id);

    // Mint the invite token, store its hash in Verification keyed
    // by `invite:{userId}`, and send the delivery email. Any
    // failure in the token/email pipeline rolls back the User row
    // via explicit delete so we don't leak orphaned accounts —
    // better-auth doesn't participate in our transaction, so a
    // rollback has to be manual here.
    try {
      const rawToken = generateRawToken();
      await prisma.verification.create({
        data: {
          identifier: buildIdentifier("invite", newUserId),
          value: hashToken(rawToken),
          expiresAt: tokenExpiry("invite"),
        },
      });

      const baseUrl = process.env.BETTER_AUTH_URL ?? new URL(request.url).origin;
      const inviteUrl = `${baseUrl}/invite/${rawToken}`;

      await sendInviteEmail({
        to: email,
        firstName,
        username,
        inviteUrl,
      });
    } catch (inviteError) {
      console.error("[Users] Invite delivery failed, rolling back user:", inviteError);
      await prisma.user.delete({ where: { id: newUserId } }).catch(() => {});
      return apiError(500, "Internal Error", "Failed to send invite email. User not created.");
    }

    // Re-read through the curated select rather than echoing better-auth's
    // `result.user` (its own shape, string id, auth-plugin fields).
    const created = await prisma.user.findUnique({
      where: { id: newUserId },
      select: userResponseSelect,
    });
    if (!created)
      return apiError(500, "Internal Error", "User created but could not be read back.");
    return respond(userResponseSchema, created, { status: 201 });
  } catch (error) {
    // Better-auth wraps Prisma errors inside its own APIError for
    // admin-plugin routes, but in Prisma 7 (driver-adapter mode)
    // the P2002 surfaces as the raw PrismaClientKnownRequestError.
    // Match both shapes so duplicate-field failures return a 409
    // with an actionable message instead of leaking a stack trace.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return conflict(uniqueConstraintMessage(error));
    }
    if (error instanceof APIError) {
      return apiError(
        Number(error.status) || 400,
        "API Error",
        error.body?.message ?? "Failed to create user",
      );
    }
    console.error("Error creating user:", error);
    return apiError(500, "Internal Error", "Failed to create user");
  }
});
