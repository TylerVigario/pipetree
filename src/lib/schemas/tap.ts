import { z } from "zod";
import { instant } from "@/lib/schemas/temporal";
import type { MainlineTap } from "@generated/prisma/client";
import { TapObligationLevel } from "@/lib/enum-metadata";
import { type SameShape } from "./common";

/**
 * Bare mainline-tap row — PATCH `/api/mainline-taps/[id]` returns the updated
 * tap with no relations. Distinct from `mainlineTapReadSchema` in
 * entries/read-schemas.ts, which nests `property` (that one rides inside the
 * mainline-inspection read; this is the standalone tap-obligation update).
 */
export const mainlineTapResponseSchema = z.object({
  id: z.number().int(),
  entryId: z.number().int(),
  submissionId: z.number().int(),
  projectId: z.number().int(),
  propertyId: z.number().int(),
  building: z.string().nullable(),
  lateralId: z.string(),
  location: z.number(),
  obligationLevel: z.nativeEnum(TapObligationLevel),
  createdAt: instant,
});

const _tapCheck: SameShape<z.input<typeof mainlineTapResponseSchema>, MainlineTap> = true;
void _tapCheck;
