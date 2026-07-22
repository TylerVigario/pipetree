import { z } from "zod";
import { instant } from "@/lib/schemas/temporal";
import type { ServiceToken } from "@generated/prisma/client";
import { requiredString, type SameShape } from "./common";

export const createServiceTokenSchema = z.object({
  name: requiredString,
  expiresAt: z.string().datetime().optional(),
});

/**
 * Token metadata for GET `/api/service-tokens` — the full row MINUS `keyHash`
 * (the bcrypt hash must never reach the wire). The contract enforces the
 * exclusion the route's select already makes.
 */
export const serviceTokenSummarySchema = z.object({
  id: z.number().int(),
  name: z.string(),
  keyPrefix: z.string(),
  lastUsedAt: instant.nullable(),
  expiresAt: instant.nullable(),
  active: z.boolean(),
  createdAt: instant,
});

/** GET `/api/service-tokens` — the metadata array. */
export const serviceTokenListResponseSchema = z.array(serviceTokenSummarySchema);

/**
 * POST `/api/service-tokens` 201 — creation receipt. Carries the raw `token`
 * (the only time the plaintext is ever returned) and omits the metadata not
 * yet meaningful at creation. Distinct from the summary shape by design.
 */
export const serviceTokenCreatedSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  keyPrefix: z.string(),
  token: z.string(),
  createdAt: instant,
});

const _summaryCheck: SameShape<
  z.input<typeof serviceTokenSummarySchema>,
  Omit<ServiceToken, "keyHash">
> = true;
const _createdCheck: SameShape<
  z.input<typeof serviceTokenCreatedSchema>,
  Pick<ServiceToken, "id" | "name" | "keyPrefix" | "createdAt"> & { token: string }
> = true;
void _summaryCheck;
void _createdCheck;
