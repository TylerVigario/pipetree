import { z } from "zod";
import { instant } from "@/lib/schemas/temporal";
import type { Client } from "@generated/prisma/client";
import { requiredString, type SameShape } from "./common";

export const createClientSchema = z.object({
  name: requiredString,
});

export const updateClientSchema = z.object({
  name: requiredString,
});

/** Lightweight `{ id, name }` for the GET `/api/clients` dropdown list. */
export const clientOptionSchema = z.object({
  id: z.number().int(),
  name: z.string(),
});

/** GET `/api/clients` — the bare option array. */
export const clientListResponseSchema = z.array(clientOptionSchema);

/** Full client row — POST `/api/clients`, PATCH `/api/clients/[id]`. */
export const clientResponseSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  createdAt: instant,
});

const _optionCheck: SameShape<
  z.input<typeof clientOptionSchema>,
  Pick<Client, "id" | "name">
> = true;
const _clientCheck: SameShape<z.input<typeof clientResponseSchema>, Client> = true;
void _optionCheck;
void _clientCheck;
