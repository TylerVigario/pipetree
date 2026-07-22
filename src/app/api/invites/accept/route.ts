import { NextRequest, NextResponse } from "next/server";
import { APIError } from "better-auth/api";
import prisma from "@/lib/db";
import { auth } from "@/lib/auth/server";
import { validatePassword, hashPassword } from "@/lib/auth/password";
import { hashToken, parseIdentifier } from "@/lib/auth/invite-token";
import { checkRateLimit } from "@/lib/auth/rate-limit";
import { RATE_LIMIT_INVITE_ACCEPT_PER_HOUR } from "@/lib/auth/limits";
import { inviteAcceptSchema, authAcceptResponseSchema } from "@/lib/schemas/auth";
import { respond } from "@/lib/api/respond";
import { apiError, badRequest, tooManyRequests, zodError } from "@/lib/api-error";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const rl = checkRateLimit(`invite-accept:${ip}`, RATE_LIMIT_INVITE_ACCEPT_PER_HOUR, 3600);
  if (!rl.allowed) {
    return tooManyRequests(rl.retryAfterSeconds ?? 60);
  }

  const raw: unknown = await request.json().catch(() => null);
  const validated = inviteAcceptSchema.safeParse(raw);
  if (!validated.success) return zodError(validated);

  const body = validated.data;

  const passwordCheck = validatePassword(body.password);
  if (!passwordCheck.valid) {
    return badRequest(passwordCheck.error!);
  }

  // Locate the invite by token hash. We don't know the userId yet,
  // so scan by value — acceptable because the table is small and
  // there's a unique index on `identifier`. A future scale-out
  // could add an index on `value` if contention appears.
  const tokenHash = hashToken(body.token);
  const invite = await prisma.verification.findFirst({
    where: { value: tokenHash, identifier: { startsWith: "invite:" } },
    select: { id: true, identifier: true, expiresAt: true },
  });

  if (!invite) {
    return badRequest("Invalid or expired invite link");
  }

  if (invite.expiresAt < new Date()) {
    // Stale row — delete it so it can't be used and so a resend
    // can create a fresh one without stepping on this identifier.
    await prisma.verification.delete({ where: { id: invite.id } }).catch(() => {});
    return badRequest("This invite link has expired");
  }

  const parsed = parseIdentifier(invite.identifier);
  if (!parsed || parsed.kind !== "invite") {
    return badRequest("Invalid invite link");
  }

  const user = await prisma.user.findUnique({
    where: { id: parsed.userId },
    select: { id: true, email: true, username: true, active: true },
  });

  if (!user) {
    return badRequest("Invalid invite link");
  }

  // Block if an admin deactivated this user after the invite was
  // sent. Without this, a deactivated user could reactivate
  // themselves by clicking a stale invite link.
  if (user.active) {
    return badRequest("Account is already active");
  }

  // Hash the new password BEFORE the transaction so an argon2
  // failure (misconfigured pepper, CPU exhaustion, whatever)
  // rolls back cleanly — we haven't touched any rows yet. Uses
  // our own hashPassword helper, which applies the same pepper
  // the better-auth config wires into emailAndPassword.password
  // so a future signInUsername will verify against it correctly.
  let newPasswordHash: string;
  try {
    newPasswordHash = await hashPassword(body.password);
  } catch (err) {
    console.error("[Invite] hashPassword failed:", err);
    return apiError(500, "Internal Error", "Failed to set password");
  }

  // Activate user + overwrite credential Account password + delete
  // the consumed invite row. All three run atomically — if any
  // step fails, the user keeps their invite row and can retry. We
  // update the Account directly instead of going through the
  // admin plugin's setUserPassword because that endpoint is
  // admin-session-gated and the invite-accept flow is public; the
  // token itself is the authorization and we've already validated
  // it above.
  //
  // providerId="credential" is better-auth's email/password
  // provider. We narrow by userId + providerId to avoid touching
  // OAuth account rows if they ever get added.
  try {
    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          active: true,
          // Stamp the onboarding completion timestamp. Stays set
          // forever, even if the user is later deactivated — the
          // "has completed onboarding" dimension is independent of
          // the admin active/inactive toggle. See the users-table
          // logic that splits Resend-invite from Activate based on
          // this column.
          onboardedAt: new Date(),
        },
      });
      await tx.account.updateMany({
        where: { userId: user.id, providerId: "credential" },
        data: { password: newPasswordHash },
      });
      await tx.verification.delete({ where: { id: invite.id } });
    });
  } catch (err) {
    console.error("[Invite] accept transaction failed:", err);
    return apiError(
      500,
      "Internal Error",
      "Failed to set password. Please ask your admin to resend the invite.",
    );
  }

  // Auto-sign-in. The response from better-auth carries Set-Cookie
  // headers we need to forward onto our own NextResponse so the
  // browser receives the session cookie (and the device cookie
  // minted by the session.create.before hook). `asResponse: true`
  // gives us the raw Response object to read headers off of.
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
      console.error("[Invite] Auto-sign-in failed:", err);
    } else {
      console.error("[Invite] Auto-sign-in error:", err);
    }
    // Password IS set at this point — the user can sign in manually
    // from /login. Returning 200 with no cookies is the graceful
    // degradation: the client redirects to /login and the user
    // types their brand-new password once.
    return respond(authAcceptResponseSchema, { ok: true, autoSignIn: false });
  }
}
