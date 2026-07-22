import { NextRequest, NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import prisma from "@/lib/db";
import { generateRawToken, hashToken, buildIdentifier, tokenExpiry } from "@/lib/auth/invite-token";
import { sendPasswordResetEmail } from "@/lib/email/mailer";
import { resetRequestSchema, passwordResetRequestResponseSchema } from "@/lib/schemas/auth";
import { zodError } from "@/lib/api-error";
import { respond } from "@/lib/api/respond";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const raw: unknown = await request.json().catch(() => null);
  const result = resetRequestSchema.safeParse(raw);
  if (!result.success) return zodError(result);

  const { identifier } = result.data;

  // Dispatch the real work as fire-and-forget so the response
  // shape AND timing are identical regardless of whether the
  // caller hit a real account. We don't await here.
  void dispatchReset(identifier, new URL(request.url).origin).catch((err) => {
    console.error("[PasswordReset] request dispatch failed:", err);
    Sentry.captureException(err, {
      tags: { area: "auth", flow: "password-reset-request" },
    });
  });

  return respond(passwordResetRequestResponseSchema, {
    ok: true,
    message: "If that account exists, a reset email has been sent.",
  });
}

async function dispatchReset(identifier: string, origin: string): Promise<void> {
  // Username + email lookups both case-insensitive so "JSmith" and
  // "jsmith@example.com" hit the same row as "jsmith" and
  // "JSmith@Example.com". Scoped to active users only — a
  // deactivated or pending-invite user can't be reset through the
  // self-serve flow; they have to go through an admin.
  const user = await prisma.user.findFirst({
    where: {
      active: true,
      OR: [
        { username: { equals: identifier, mode: "insensitive" } },
        { email: { equals: identifier, mode: "insensitive" } },
      ],
    },
    select: { id: true, email: true, username: true, firstName: true },
  });

  if (!user) return;

  // Invalidate any outstanding reset tokens for this user before
  // minting a new one. Multiple live tokens for one user would
  // mean multiple concurrent reset windows — harmless but messy.
  const rowIdentifier = buildIdentifier("reset", user.id);
  await prisma.verification.deleteMany({ where: { identifier: rowIdentifier } });

  const rawToken = generateRawToken();
  await prisma.verification.create({
    data: {
      identifier: rowIdentifier,
      value: hashToken(rawToken),
      expiresAt: tokenExpiry("reset"),
    },
  });

  const baseUrl = process.env.BETTER_AUTH_URL ?? origin;
  const resetUrl = `${baseUrl}/reset/${rawToken}`;

  await sendPasswordResetEmail({
    to: user.email,
    firstName: user.firstName,
    username: user.username,
    resetUrl,
  });
}
