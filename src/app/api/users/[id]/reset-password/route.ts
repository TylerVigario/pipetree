import { withApiContext, policies } from "@/lib/api/with-api-context";
import { apiError, badRequest, notFound } from "@/lib/api-error";
import prisma from "@/lib/db";
import { parseId } from "@/lib/validation";
import { generateRawToken, hashToken, buildIdentifier, tokenExpiry } from "@/lib/auth/invite-token";
import { sendPasswordResetEmail } from "@/lib/email/mailer";
import { respond } from "@/lib/api/respond";
import { resetPasswordSentResponseSchema } from "@/lib/schemas/auth";

export const POST = withApiContext<{ id: string }>(
  policies.admin,
  async ({ request, ctx, params }) => {
    const userId = parseId(params.id);
    if (!userId) return notFound("User");

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        firstName: true,
        username: true,
        active: true,
        onboardedAt: true,
      },
    });

    if (!user) {
      return notFound("User");
    }

    if (!user.onboardedAt) {
      return badRequest("User hasn't completed onboarding yet. Use 'Resend invite' instead.");
    }

    if (!user.active) {
      return badRequest("User is deactivated. Reactivate before resetting their password.");
    }

    // Invalidate any outstanding reset token for this user so the
    // admin-initiated one is the only live path. Matches the
    // self-serve route's behavior — a user can only have one reset
    // window open at a time, regardless of who opened it.
    const identifier = buildIdentifier("reset", user.id);
    await prisma.verification.deleteMany({ where: { identifier } });

    const rawToken = generateRawToken();
    await prisma.verification.create({
      data: {
        identifier,
        value: hashToken(rawToken),
        expiresAt: tokenExpiry("reset"),
      },
    });

    const baseUrl = process.env.BETTER_AUTH_URL ?? new URL(request.url).origin;
    const resetUrl = `${baseUrl}/reset/${rawToken}`;

    try {
      await sendPasswordResetEmail({
        to: user.email,
        firstName: user.firstName,
        username: user.username,
        resetUrl,
      });
    } catch (err) {
      console.error("[Users/ResetPassword] email delivery failed:", err);
      return apiError(
        500,
        "Internal Error",
        "Token was generated but email delivery failed. Please try again.",
      );
    }

    // Coarse audit trail until we add a proper UserAudit table.
    // The combination of admin userId + target userId + timestamp is
    // enough to answer "who reset whom and when" from dev logs.
    console.log(
      `[Users/ResetPassword] admin=${ctx.userId} target=${user.id} (${user.username}) reset link sent to ${user.email}`,
    );

    return respond(resetPasswordSentResponseSchema, { ok: true, sentTo: user.email });
  },
);
