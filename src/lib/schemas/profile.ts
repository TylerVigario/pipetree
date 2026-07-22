import { z } from "zod";
import type { Prisma } from "@generated/prisma/client";
import { nullableId, userRoleSchema, type SameShape } from "./common";

export const updateProfileSchema = z.object({
  firstName: z.string().trim().min(1, "First name cannot be blank").optional(),
  lastName: z.string().trim().min(1, "Last name cannot be blank").optional(),
  initials: z
    .string()
    .trim()
    .min(1, "Initials cannot be blank")
    .transform((v) => v.toUpperCase())
    .optional(),
  truckId: nullableId.optional(),
  notifyNewSubmissions: z.boolean().optional(),
  notifyReminders: z.boolean().optional(),
  currentPassword: z.string().optional(),
  newPassword: z.string().optional(),
});

export type UpdateProfileRequest = z.infer<typeof updateProfileSchema>;

/**
 * The current user's own profile — GET + PUT `/api/profile`. Narrower than the
 * admin user shape: includes both notify flags, omits active/onboardedAt
 * (a user views/edits their own preferences, not their account status). The
 * matching `profileSelect` is the projection both handlers query through.
 */
export const profileSelect = {
  id: true,
  username: true,
  firstName: true,
  lastName: true,
  email: true,
  role: true,
  initials: true,
  notifyNewSubmissions: true,
  notifyReminders: true,
} as const satisfies Prisma.UserSelect;

export const profileResponseSchema = z.object({
  id: z.number().int(),
  username: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  email: z.string(),
  role: userRoleSchema,
  initials: z.string(),
  notifyNewSubmissions: z.boolean(),
  notifyReminders: z.boolean(),
});

type ProfilePayload = Prisma.UserGetPayload<{ select: typeof profileSelect }>;
const _profileCheck: SameShape<z.input<typeof profileResponseSchema>, ProfilePayload> = true;
void _profileCheck;
