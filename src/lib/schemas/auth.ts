import { z } from "zod";
import { requiredString } from "./common";

export const inviteAcceptSchema = z.object({
  token: requiredString,
  password: requiredString,
});

export const resetRequestSchema = z.object({
  identifier: requiredString,
});

export const resetAcceptSchema = z.object({
  token: requiredString,
  password: requiredString,
});

/**
 * Response for the invite-accept + password-reset-accept flows. `autoSignIn`
 * tells the client whether the server signed the user in (set-cookie present)
 * or they must sign in manually — the client redirects to /login when it's
 * `false`. Always present now (the cookie path used to omit it).
 */
export const authAcceptResponseSchema = z.object({
  ok: z.boolean(),
  autoSignIn: z.boolean(),
});

/** Response for the admin "send reset link" action — echoes where it went. */
export const resetPasswordSentResponseSchema = z.object({
  ok: z.boolean(),
  sentTo: z.string(),
});

/**
 * Public POST `/api/password-reset/request` — always the same body regardless
 * of whether the account exists (no account enumeration).
 */
export const passwordResetRequestResponseSchema = z.object({
  ok: z.boolean(),
  message: z.string(),
});
