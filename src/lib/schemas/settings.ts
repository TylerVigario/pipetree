import { z } from "zod";
import { instant } from "@/lib/schemas/temporal";
import type { Settings } from "@generated/prisma/client";
import { timeFormatSchema, type SameShape } from "./common";

// Brand text fields: nullable for the three optional ones
// (appShortName / appOwner / logoFile) so admin UI + CLI can clear
// them by sending null. appName is required-non-null at the DB
// layer; allowing null here would mean a next admin save blanks it
// out, which is never what the operator wants.

export const updateSettingsSchema = z.object({
  softCutoffTime: timeFormatSchema.optional(),
  hardCutoffTime: timeFormatSchema.optional(),
  appName: z.string().min(1).max(200).optional(),
  appShortName: z.string().min(1).max(40).nullable().optional(),
  appOwner: z.string().min(1).max(200).nullable().optional(),
  logoFile: z.string().min(1).max(200).nullable().optional(),
});

export type UpdateSettingsRequest = z.infer<typeof updateSettingsSchema>;

/** The Settings singleton — GET + PUT `/api/settings` return the full row. */
export const settingsResponseSchema = z.object({
  id: z.number().int(),
  softCutoffTime: z.string(),
  hardCutoffTime: z.string(),
  appName: z.string(),
  appShortName: z.string().nullable(),
  appOwner: z.string().nullable(),
  logoFile: z.string().nullable(),
  updatedAt: instant,
});

const _settingsCheck: SameShape<z.input<typeof settingsResponseSchema>, Settings> = true;
void _settingsCheck;
