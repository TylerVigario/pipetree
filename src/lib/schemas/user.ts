import { z } from "zod";
import { instant } from "@/lib/schemas/temporal";
import type { Prisma } from "@generated/prisma/client";
import { requiredString, emailSchema, userRoleSchema, nullableId, type SameShape } from "./common";

export const createUserSchema = z.object({
  username: requiredString,
  firstName: requiredString,
  lastName: requiredString,
  email: emailSchema,
  role: userRoleSchema.optional(),
  initials: z
    .string()
    .trim()
    .min(1)
    .transform((v) => v.toUpperCase())
    .optional(),
  truckId: nullableId.optional(),
  notifyNewSubmissions: z.boolean().optional(),
});

export type CreateUserRequest = z.infer<typeof createUserSchema>;

export const updateUserSchema = z.object({
  firstName: z.string().trim().min(1, "First name cannot be blank").optional(),
  lastName: z.string().trim().min(1, "Last name cannot be blank").optional(),
  email: emailSchema.optional(),
  role: userRoleSchema.optional(),
  initials: z
    .string()
    .trim()
    .min(1, "Initials cannot be blank")
    .transform((v) => v.toUpperCase())
    .optional(),
  truckId: nullableId.optional(),
  notifyNewSubmissions: z.boolean().optional(),
  active: z.boolean().optional(),
});

export type UpdateUserRequest = z.infer<typeof updateUserSchema>;

/**
 * Curated user wire shape — the response contract for every user read/write.
 * Critically NOT the full row: User carries auth-plugin fields (`banned`,
 * `banReason`, `emailVerified`, `displayUsername`, …) that must never reach
 * the wire. The matching `userResponseSelect` is the projection all four
 * paths query through; better-auth's create/update return their own shapes
 * (and the old no-op PATCH echoed the whole row), so those handlers re-read
 * through this select rather than echoing — one shape, no leakage.
 */
export const userResponseSelect = {
  id: true,
  username: true,
  firstName: true,
  lastName: true,
  email: true,
  role: true,
  initials: true,
  notifyNewSubmissions: true,
  active: true,
  onboardedAt: true,
  createdAt: true,
} as const satisfies Prisma.UserSelect;

export type UserResponsePayload = Prisma.UserGetPayload<{ select: typeof userResponseSelect }>;

export const userResponseSchema = z.object({
  id: z.number().int(),
  username: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  role: userRoleSchema,
  initials: z.string(),
  notifyNewSubmissions: z.boolean(),
  active: z.boolean(),
  onboardedAt: instant.nullable(),
  createdAt: instant,
});

/** GET `/api/users` — the array of curated user rows. */
export const userListResponseSchema = z.array(userResponseSchema);

const _userCheck: SameShape<z.input<typeof userResponseSchema>, UserResponsePayload> = true;
void _userCheck;

/**
 * GET `/api/users/check-availability` — per-field availability. Each key is
 * present only when that field was supplied in the query, so all are optional.
 */
export const checkAvailabilityResponseSchema = z.object({
  username: z.object({ available: z.boolean() }).optional(),
  email: z.object({ available: z.boolean() }).optional(),
  initials: z.object({ available: z.boolean() }).optional(),
});
