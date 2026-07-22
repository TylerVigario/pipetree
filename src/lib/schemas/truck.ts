import { z } from "zod";
import { instant } from "@/lib/schemas/temporal";
import type { Truck } from "@generated/prisma/client";
import { requiredString, type SameShape } from "./common";

export const createTruckSchema = z.object({
  name: requiredString,
  friendlyName: z.string().trim().optional(),
  active: z.boolean().optional(),
});

export const updateTruckSchema = z.object({
  name: z.string().trim().min(1, "Truck name cannot be blank").optional(),
  friendlyName: z.string().trim().optional(),
  active: z.boolean().optional(),
});

/** Lightweight `{ id, name }` for the GET `/api/trucks` dropdown list. */
export const truckOptionSchema = z.object({
  id: z.number().int(),
  name: z.string(),
});

/** GET `/api/trucks` — the bare option array. */
export const truckListResponseSchema = z.array(truckOptionSchema);

/** Full truck row — POST `/api/trucks`, GET + PATCH `/api/trucks/[id]`. */
export const truckResponseSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  friendlyName: z.string().nullable(),
  active: z.boolean(),
  createdAt: instant,
  updatedAt: instant,
});

const _optionCheck: SameShape<z.input<typeof truckOptionSchema>, Pick<Truck, "id" | "name">> = true;
const _truckCheck: SameShape<z.input<typeof truckResponseSchema>, Truck> = true;
void _optionCheck;
void _truckCheck;
