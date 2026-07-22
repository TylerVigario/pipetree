import { z } from "zod";
import { instant } from "@/lib/schemas/temporal";
import type { MainlineInspection } from "@generated/prisma/client";
import { QcStatus, TapObligationLevel } from "@/lib/enum-metadata";
import { type SameShape } from "./common";

export const verifySchema = z.object({
  step: z.enum(["videoReceived", "mapUpdated"]),
  completed: z.boolean(),
});

export const qcSchema = z.object({
  qcNotes: z.string().nullable().optional(),
  qcStatus: z.nativeEnum(QcStatus).nullable().optional(),
});

/**
 * PATCH `/api/entries/[entryId]/qc` — the narrow QC result the route returns
 * (a `select: { qcStatus, qcNotes }` on the inspection child). All three
 * inspection types share these columns.
 */
export const qcResponseSchema = z.object({
  qcStatus: z.nativeEnum(QcStatus).nullable(),
  qcNotes: z.string().nullable(),
});

/**
 * PATCH `/api/entries/[entryId]/verify` — the verification-step columns the
 * route selects (`VERIFY_SELECT`). Shared across the inspection types.
 */
export const verifyResponseSchema = z.object({
  id: z.number().int(),
  videoReceivedBy: z.number().int().nullable(),
  videoReceivedAt: instant.nullable(),
  mapUpdatedBy: z.number().int().nullable(),
  mapUpdatedAt: instant.nullable(),
});

const _qcCheck: SameShape<
  z.input<typeof qcResponseSchema>,
  Pick<MainlineInspection, "qcStatus" | "qcNotes">
> = true;
const _verifyCheck: SameShape<
  z.input<typeof verifyResponseSchema>,
  Pick<
    MainlineInspection,
    "id" | "videoReceivedBy" | "videoReceivedAt" | "mapUpdatedBy" | "mapUpdatedAt"
  >
> = true;
void _qcCheck;
void _verifyCheck;

/** Mainline-tap obligation level: full (inspect to foundation),
 *  pl (property line only), nr (not required). */
export const tapObligationSchema = z.object({
  obligationLevel: z.nativeEnum(TapObligationLevel),
});
