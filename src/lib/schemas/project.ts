import { z } from "zod";
import { instant } from "@/lib/schemas/temporal";
import type { Prisma, Project } from "@generated/prisma/client";
import { requiredString, uppercaseString, type SameShape } from "./common";

export const createProjectSchema = z.object({
  name: requiredString,
  clientId: z.number().int().positive(),
  city: requiredString,
  state: uppercaseString,
  latitude: z.number(),
  longitude: z.number(),
  radius: z.number().positive().optional(),
  houseNumber: z.string().nullable().optional(),
  streetName: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  placeId: z.string().nullable().optional(),
});

export const updateProjectSchema = z.object({
  name: z.string().trim().min(1, "Project name cannot be blank").optional(),
  clientId: z.number().int().positive().nullable().optional(),
  active: z.boolean().optional(),
  city: z.string().trim().min(1).optional(),
  state: uppercaseString.optional(),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  houseNumber: z.string().nullable().optional(),
  streetName: z.string().nullable().optional(),
  address: z.string().nullable().optional(),
  placeId: z.string().nullable().optional(),
  radius: z.number().positive().optional(),
  locationLocked: z.boolean().optional(),
});

/** Lightweight `{ id, name }` for the GET `/api/projects` typeahead list. */
export const projectOptionSchema = z.object({
  id: z.number().int(),
  name: z.string(),
});

/** GET `/api/projects` — the bare option array. */
export const projectListResponseSchema = z.array(projectOptionSchema);

/** GET `/api/projects/[id]` — the deliberately-thin detail (id, name, client). */
export const projectSummarySchema = z.object({
  id: z.number().int(),
  name: z.string(),
  client: z.object({ id: z.number().int(), name: z.string() }),
});

/** Full project row — POST `/api/projects`, PATCH `/api/projects/[id]`. */
export const projectResponseSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  clientId: z.number().int(),
  active: z.boolean(),
  latitude: z.number(),
  longitude: z.number(),
  city: z.string(),
  state: z.string(),
  houseNumber: z.string().nullable(),
  streetName: z.string().nullable(),
  address: z.string().nullable(),
  placeId: z.string().nullable(),
  radius: z.number(),
  locationLocked: z.boolean(),
  createdAt: instant,
  updatedAt: instant,
});

type ProjectSummaryPayload = Prisma.ProjectGetPayload<{
  select: { id: true; name: true; client: { select: { id: true; name: true } } };
}>;

const _optionCheck: SameShape<
  z.input<typeof projectOptionSchema>,
  Pick<Project, "id" | "name">
> = true;
const _summaryCheck: SameShape<z.input<typeof projectSummarySchema>, ProjectSummaryPayload> = true;
const _projectCheck: SameShape<z.input<typeof projectResponseSchema>, Project> = true;
void _optionCheck;
void _summaryCheck;
void _projectCheck;

// ── Project sub-route response shapes ─────────────────────────────────

/** GET `/api/projects/[id]/completion` — derived rollup (pace + completion). */
export const projectCompletionResponseSchema = z.object({
  completionPct: z.number(),
  daysRemaining: z.number().nullable(),
});

/**
 * GET `/api/projects/[id]/access-point-ids` and `/pipe-ids` — both return the
 * same `{ ids }` suggestion list (access-point ids / lateral-or-branch ids).
 */
export const idSuggestionsResponseSchema = z.object({
  ids: z.array(z.string()),
});

/** POST `/api/projects/[id]/properties` — the resolved Property (find-or-create). */
export const propertyResponseSchema = z.object({
  id: z.number().int(),
  houseNumber: z.string(),
  streetName: z.string(),
  placeId: z.string().nullable(),
  latitude: z.number(),
  longitude: z.number(),
});

const _propertyCheck: SameShape<
  z.input<typeof propertyResponseSchema>,
  Pick<
    import("@generated/prisma/client").Property,
    "id" | "houseNumber" | "streetName" | "placeId" | "latitude" | "longitude"
  >
> = true;
void _propertyCheck;

/** GET `/api/projects/[id]/properties` — every resolved Property in the
 *  project. The client-side project-property cache hydrates from this: it's the
 *  display source for propertyId-only form state and the local-first
 *  address index that lets autocomplete answer known addresses without a Google
 *  round-trip. */
export const projectPropertiesResponseSchema = z.array(propertyResponseSchema);
