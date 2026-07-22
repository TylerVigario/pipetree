/**
 * Cross-type primitives for the 20 typed entry modules.
 *
 * Intentionally minimal. Only things used by multiple per-type files
 * live here. No per-type shapes, no per-type writes, no per-type
 * reads — those live in their own `entries/<type>.ts` files.
 *
 * Nothing in this file imports from a sibling per-type module. The
 * cross-type reader (`loadSubmissionEntries`) lives in `load.ts` so
 * the import graph stays acyclic.
 */

import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import { normalizeStreet } from "@/lib/address-utils";
import type { PrismaClient } from "../../../../generated/prisma/client.js";

// The pure, isomorphic refinements + `buildingFieldSchema` moved to
// `./refinements` (client-safe — no Prisma) so the entry form schemas can
// reuse them. Re-exported here so existing server-side wire-schema imports
// (`import { refineAccessPointPair } from "./shared"`) keep working.
export {
  attemptTimeSchema,
  buildingFieldSchema,
  refineAccessPointPair,
  refineResultNotes,
  refineScheduledAccess,
  refineSingleAccessPoint,
  scheduledReturnSchema,
} from "./refinements";

// ============================================================================
// Shared input primitives
// ============================================================================

/**
 * Address tuple for Property resolution. One Property per physical lot
 * (Google Place / pinned coords) per project. `placeId` is set when the
 * address was picked from Google Places autocomplete; `latitude`/
 * `longitude` are always set because the operator pins every address.
 *
 * `building` is intentionally NOT here. Multiple buildings on one lot
 * (Main House + ADU, units A/B/C) share the same Property; the building
 * qualifier travels separately on the inspection or tap that needs it.
 * See `docs/pipe-tree/addresses-laterals-branches.md` Rule 5.
 */
export interface AddressInput {
  houseNumber: string;
  streetName: string;
  placeId: string | null;
  latitude: number;
  longitude: number;
}

/** Zod schema matching `AddressInput` — the single address-shape
 *  validator reused by every address-bearing per-type schema. */
export const addressInputSchema = z.object({
  houseNumber: z.string().min(1),
  streetName: z.string().min(1),
  placeId: z.string().nullable(),
  latitude: z.number(),
  longitude: z.number(),
}) satisfies z.ZodType<AddressInput>;

/** Zod schema for `BasePatchFields` — the narrow set of base-row
 *  columns the generic PATCH body may touch. PM-workflow fields
 *  (`qcStatus`, `qcNotes`, `videoReceived*`, `mapUpdated*`) live on
 *  the inspection typed children, not the base — they have their own
 *  routes (`/qc`, `/accept`, `/verify`) and are not patchable here. */
export const basePatchFieldsSchema = z.object({
  notes: z.string().nullable().optional(),
});

/** Base wire fields on every typed POST body: `sortOrder` is optional
 *  (server calculates `max+1` when absent); `notes` is required (null
 *  permitted); `fromDraftId` is set when finalizing a draft. The
 *  route handler spreads these into the typed `createX` call. */
export const basePostWireSchema = z.object({
  sortOrder: z.number().int().nonnegative().optional(),
  notes: z.string().nullable(),
  fromDraftId: z.number().int().positive().optional(),
});

/** Base-entry fields settable at create time on every typed entry. */
export interface BaseCreateFields {
  submissionId: number;
  projectId: number;
  sortOrder: number;
  notes: string | null;
  /** Override the default `createdAt` (seed scripts / backfills). */
  createdAt?: Date;
}

/** Base-entry fields patchable on every typed entry. PM-workflow
 *  fields live on the inspection typed children and patch via their
 *  dedicated routes, not here. */
export interface BasePatchFields {
  notes?: string | null;
}

// ============================================================================
// Shared Prisma types
// ============================================================================

export type PrismaTx = PrismaClient | Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

/**
 * Base SubmissionEntry include used by every per-type read. Each
 * per-type file wraps this under its `entry` relation include so the
 * returned row carries base fields + files + taps (for inspections).
 *
 * PM-workflow relations (`qcStatus`, `videoConfirmer`, `mapUpdater`)
 * live on the inspection typed children, not here — readers that
 * need them include those relations on the typed child row directly.
 */
export const baseEntryInclude = {
  attachments: {
    // `id` as a final tiebreaker keeps render order deterministic when
    // multiple uploads land in the same millisecond (Prisma's
    // `@default(now())` is TIMESTAMP(3) — ms precision). Autoincrement
    // `id` is monotonic in insert order so collisions can't tie.
    orderBy: [{ category: "asc" as const }, { createdAt: "asc" as const }, { id: "asc" as const }],
    include: {
      imageMetadata: true,
      pdfMetadata: true,
    },
  },
} as const satisfies Prisma.SubmissionEntryInclude;

/**
 * Bump `SubmissionEntry.updatedAt` on every typed-entry write,
 * even when only the typed-child row changed. Polling on other
 * devices uses this column for divergence detection — a child-only
 * patch (e.g. a result-code change on a lateral inspection) wouldn't
 * otherwise advance it, and the peer-device tab would never see the
 * update without a hard refresh.
 *
 * Call once at the end of every `update<Type>` helper, inside the
 * same `tx`. Cheap (a single bump on a row we've already touched in
 * the same transaction), and Prisma's `@updatedAt` semantics handle
 * the timestamp itself when `data` is non-empty — but we pass an
 * explicit `updatedAt: new Date()` to make the intent obvious and
 * to also work when no other base column happens to be in `data`.
 */
export async function touchEntry(tx: PrismaTx, entryId: number): Promise<void> {
  await tx.submissionEntry.update({
    where: { id: entryId },
    data: { updatedAt: new Date() },
  });
}

// ============================================================================
// Property resolution — the one shared write primitive
// ============================================================================

/**
 * Find an existing Property row in the project or create a new one.
 *
 * Match priority:
 *   1. (projectId, placeId) — Google-verified picks win, exact dedup.
 *   2. (projectId, streetName, houseNumber) — tuple fallback for
 *      manual-pin addresses. If a tuple match exists with no placeId
 *      but we now have one, the existing row is backfilled.
 *
 * `building` is intentionally NOT part of the lookup. One physical lot
 * = one Property; multi-building lots are represented by per-row
 * `building` values on inspections + taps. See
 * `docs/pipe-tree/addresses-laterals-branches.md` Rule 5.
 *
 * Used by every address-bearing typed write AND by every tap insert —
 * the tap's `propertyId` resolves via the same function the inspection
 * children use, so the FK points at the same Property row.
 */
export async function resolveProperty(
  tx: PrismaTx,
  projectId: number,
  address: AddressInput,
): Promise<number> {
  const normalizedStreet = normalizeStreet(address.streetName);

  if (address.placeId) {
    const byPlace = await tx.property.findUnique({
      where: { projectId_placeId: { projectId, placeId: address.placeId } },
    });
    if (byPlace) return byPlace.id;
  }

  const byTuple = await tx.property.findFirst({
    where: { projectId, streetName: normalizedStreet, houseNumber: address.houseNumber },
  });
  if (byTuple) {
    if (address.placeId && !byTuple.placeId) {
      await tx.property.update({
        where: { id: byTuple.id },
        data: { placeId: address.placeId },
      });
    }
    return byTuple.id;
  }

  const created = await tx.property.create({
    data: {
      projectId,
      houseNumber: address.houseNumber,
      streetName: normalizedStreet,
      placeId: address.placeId,
      latitude: address.latitude,
      longitude: address.longitude,
    },
  });
  return created.id;
}
