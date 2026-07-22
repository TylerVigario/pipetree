import { NextResponse } from "next/server";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { apiError, badRequest, notFound } from "@/lib/api-error";
import prisma from "@/lib/db";
import { parseId } from "@/lib/validation";
import { generateRawToken, hashToken, buildIdentifier, tokenExpiry } from "@/lib/auth/invite-token";
import { sendInviteEmail } from "@/lib/email/mailer";

export const POST = withApiContext<{ id: string }>(policies.admin, async ({ request, params }) => {
  const userId = parseId(params.id);
  if (!userId) return notFound("User");

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, firstName: true, username: true, active: true },
  });

  if (!user) {
    return notFound("User");
  }

  if (user.active) {
    return badRequest("User is already active. Use password reset instead.");
  }

  const identifier = buildIdentifier("invite", userId);

  // Invalidate any outstanding invite rows for this user before
  // minting a new one — otherwise the old token would stay usable
  // until its own expiry, and "resend" would mean "two live invites."
  await prisma.verification.deleteMany({ where: { identifier } });

  const rawToken = generateRawToken();
  await prisma.verification.create({
    data: {
      identifier,
      value: hashToken(rawToken),
      expiresAt: tokenExpiry("invite"),
    },
  });

  const baseUrl = process.env.BETTER_AUTH_URL ?? new URL(request.url).origin;
  const inviteUrl = `${baseUrl}/invite/${rawToken}`;

  try {
    await sendInviteEmail({
      to: user.email,
      firstName: user.firstName,
      username: user.username,
      inviteUrl,
    });
  } catch (err) {
    // Token row stays even on email failure — caller can retry and
    // the same Verification row is still valid. Only the delivery
    // failed, not the token generation.
    console.error("[Users/Invite] Resend email failed:", err);
    return apiError(
      500,
      "Internal Error",
      "Token was generated but email delivery failed. Please try again.",
    );
  }

  return new NextResponse(null, { status: 204 });
});
