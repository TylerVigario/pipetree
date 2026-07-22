import { NextRequest, NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { APIError } from "better-auth/api";
import prisma from "@/lib/db";
import { auth } from "@/lib/auth/server";
import { validatePassword, hashPassword } from "@/lib/auth/password";
import { hashToken, parseIdentifier } from "@/lib/auth/invite-token";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { RATE_LIMIT_RESET_ACCEPT_PER_HOUR } from "@/lib/auth/limits";
import { resetAcceptSchema, authAcceptResponseSchema } from "@/lib/schemas/auth";
import { respond } from "@/lib/api/respond";
import { apiError, badRequest, tooManyRequests, zodError } from "@/lib/api-error";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const rl = checkRateLimit(`reset-accept:${ip}`, RATE_LIMIT_RESET_ACCEPT_PER_HOUR, 3600);
  if (!rl.allowed) {
    return tooManyRequests(rl.retryAfterSeconds ?? 60);
  }

  const raw: unknown = await request.json().catch(() => null);
  const validated = resetAcceptSchema.safeParse(raw);
  if (!validated.success) return zodError(validated);

  const body = validated.data;

  const passwordCheck = validatePassword(body.password);
  if (!passwordCheck.valid) {
    return badRequest(passwordCheck.error!);
  }

  // Look up the token row by its hash + reset prefix. Scanning
  // by value is fine at this table's scale.
  const tokenHash = hashToken(body.token);
  const resetRow = await prisma.verification.findFirst({
    where: { value: tokenHash, identifier: { startsWith: "reset:" } },
    select: { id: true, identifier: true, expiresAt: true },
  });

  if (!resetRow) {
    return badRequest("Invalid or expired reset link");
  }

  if (resetRow.expiresAt < new Date()) {
    // Prune stale row and surface a distinct expiry error so the
    // UI can show "this link expired, please request a new one"
    // instead of the generic "invalid" message.
    await prisma.verification.delete({ where: { id: resetRow.id } }).catch(() => {});
    return badRequest("This reset link has expired");
  }

  const parsed = parseIdentifier(resetRow.identifier);
  if (!parsed || parsed.kind !== "reset") {
    return badRequest("Invalid reset link");
  }

  const user = await prisma.user.findUnique({
    where: { id: parsed.userId },
    select: { id: true, active: true, username: true },
  });

  if (!user || !user.active) {
    return badRequest("Account unavailable");
  }

  let newPasswordHash: string;
  try {
    newPasswordHash = await hashPassword(body.password);
  } catch (err) {
    console.error("[PasswordReset] hashPassword failed:", err);
    Sentry.captureException(err, {
      tags: { area: "auth", flow: "password-reset-accept", step: "hash" },
    });
    return apiError(500, "Internal Error", "Failed to set password");
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.account.updateMany({
        where: { userId: user.id, providerId: "credential" },
        data: { password: newPasswordHash },
      });
      // Wipe every session for this user. Any other device that
      // was signed in loses its cookie on next request (device-
      // binding verification will also fail for it since the row
      // is gone), forcing a fresh login with the new password.
      await tx.session.deleteMany({ where: { userId: user.id } });
      await tx.verification.delete({ where: { id: resetRow.id } });
    });
  } catch (err) {
    console.error("[PasswordReset] accept transaction failed:", err);
    Sentry.captureException(err, {
      tags: { area: "auth", flow: "password-reset-accept", step: "tx" },
    });
    return apiError(
      500,
      "Internal Error",
      "Failed to reset password. Please try again or request a new link.",
    );
  }

  // Auto-sign-in on the current device. Same `asResponse: true`
  // cookie-forwarding pattern the invite-accept route uses —
  // better-auth returns a Response carrying the Set-Cookie
  // headers (session token + device cookie from our create-hook),
  // and we pipe those onto our JSON response so the browser lands
  // on the caller's page with a live session already in place.
  try {
    const signInResponse = await auth.api.signInUsername({
      body: { username: user.username, password: body.password },
      headers: request.headers,
      asResponse: true,
    });

    if (!signInResponse.ok) {
      return respond(authAcceptResponseSchema, { ok: true, autoSignIn: false });
    }

    const res = respond(authAcceptResponseSchema, { ok: true, autoSignIn: true });
    for (const cookie of signInResponse.headers.getSetCookie()) {
      res.headers.append("set-cookie", cookie);
    }
    return res;
  } catch (err) {
    if (err instanceof APIError) {
      console.error("[PasswordReset] Auto-sign-in failed:", err);
    } else {
      console.error("[PasswordReset] Auto-sign-in error:", err);
    }
    Sentry.captureException(err, {
      tags: { area: "auth", flow: "password-reset-accept", step: "auto-sign-in" },
    });
    // Password IS set and the user's old sessions are gone.
    // Gracefully fall back to "bounce to /login" — the user
    // types the brand-new password once and is on their way.
    return respond(authAcceptResponseSchema, { ok: true, autoSignIn: false });
  }
}
