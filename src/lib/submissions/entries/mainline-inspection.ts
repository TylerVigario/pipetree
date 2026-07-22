import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import {
  AccessPointType,
  Direction,
  EntryType,
  PipeSystem,
  ResultCode,
  TapObligationLevel,
} from "@/lib/enum-metadata";
import { patchesSchema } from "@/lib/submissions/patches";
import {
  BaseCreateFields,
  BasePatchFields,
  PrismaTx,
  basePostWireSchema,
  baseEntryInclude,
  buildingFieldSchema,
  refineAccessPointPair,
  refineResultNotes,
  touchEntry,
} from "./shared";

// ============================================================================
// Shapes
// ============================================================================

/** Mainline tap discovered during a mainline inspection — declares
 *  the lateral teeing off at the recorded footage. `address` resolves
 *  to the same Property the lateral inspection at that address
 *  references. `building` is the destination building qualifier and
 *  lives on the MainlineTap row, not on Property. */
export interface MainlineTapInput {
  propertyId: number;
  building: string | null;
  lateralId: string;
  /** Footage along the mainline run where the tap was recorded. */
  location: number;
  /** Strictest-first: `full` > `pl` > `nr`. */
  obligationLevel: TapObligationLevel;
}

export interface MainlineInspectionInput {
  pipeSystem: PipeSystem;
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
  direction: Direction;
  isContinuation: boolean;
  distance: number;
  resultCode: ResultCode;
  /** Inches. Optional. */
  depthFrom: number | null;
  /** Inches. Optional. */
  depthTo: number | null;
  /** Surface-only inspection — no crawler or push camera was run.
   *  Distance still measured (walk wheel); result + access points are
   *  operator judgment. See docs/entry/visual-inspection-mode.md. */
  visualOnly: boolean;
  taps: MainlineTapInput[];
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const mainlineTapInputSchema = z.object({
  propertyId: z.number().int().positive(),
  building: buildingFieldSchema,
  lateralId: z.string().min(1),
  location: z.number(),
  obligationLevel: z.nativeEnum(TapObligationLevel),
}) satisfies z.ZodType<MainlineTapInput>;

const mainlineInspectionInputSchema = z
  .object({
    pipeSystem: z.nativeEnum(PipeSystem),
    fromType: z.nativeEnum(AccessPointType),
    fromId: z.string(),
    toType: z.nativeEnum(AccessPointType),
    toId: z.string(),
    direction: z.nativeEnum(Direction),
    isContinuation: z.boolean(),
    distance: z.number(),
    resultCode: z.nativeEnum(ResultCode),
    depthFrom: z.number().int().nullable(),
    depthTo: z.number().int().nullable(),
    visualOnly: z.boolean(),
    taps: z.array(mainlineTapInputSchema),
  })
  .superRefine(refineAccessPointPair) satisfies z.ZodType<MainlineInspectionInput>;

export const mainlineInspectionCreateSchema = basePostWireSchema
  .extend({ mainlineInspection: mainlineInspectionInputSchema })
  .superRefine((val, ctx) => {
    refineResultNotes(val.notes, val.mainlineInspection.resultCode, ctx);
  });

export const mainlineInspectionPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

/** Stable tap ordering. `location` isn't unique per entry, so a tiebreaker
 *  keeps the read include and the conflict snapshot positionally consistent —
 *  otherwise PATCH conflict detection on the wholesale-replace taps array can
 *  false-positive on location ties. Shared by both. */
const mainlineTapOrder: Prisma.MainlineTapOrderByWithRelationInput[] = [
  { location: "asc" },
  { id: "asc" },
];

export const mainlineInspectionReadInclude = {
  entry: {
    include: {
      ...baseEntryInclude,
      mainlineTaps: {
        orderBy: mainlineTapOrder,
        include: { property: true },
      },
    },
  },
} as const satisfies Prisma.MainlineInspectionInclude;

export type MainlineInspectionRead = Prisma.MainlineInspectionGetPayload<{
  include: typeof mainlineInspectionReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createMainlineInspection(
  tx: PrismaTx,
  args: BaseCreateFields & { input: MainlineInspectionInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.mainline_inspection,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.mainlineInspection.create({
    data: {
      id: entry.id,
      pipeSystem: input.pipeSystem,
      fromType: input.fromType,
      fromId: input.fromId,
      toType: input.toType,
      toId: input.toId,
      direction: input.direction,
      isContinuation: input.isContinuation,
      distance: input.distance,
      resultCode: input.resultCode,
      depthFrom: input.depthFrom,
      depthTo: input.depthTo,
      visualOnly: input.visualOnly,
    },
  });

  for (const t of input.taps) {
    await tx.mainlineTap.create({
      data: {
        entryId: entry.id,
        submissionId,
        projectId,
        propertyId: t.propertyId,
        building: t.building,
        lateralId: t.lateralId,
        location: t.location,
        obligationLevel: t.obligationLevel,
      },
    });
  }

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateMainlineInspection(
  tx: PrismaTx,
  args: {
    entryId: number;
    submissionId: number;
    projectId: number;
    base?: BasePatchFields;
    child?: Partial<Omit<MainlineInspectionInput, "taps">>;
    taps?: MainlineTapInput[];
  },
): Promise<void> {
  const { entryId, submissionId, projectId, base, child, taps } = args;

  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.mainlineInspection.update({ where: { id: entryId }, data: child });
  }
  if (taps !== undefined) {
    // Wholesale-replace: wipe the entry's mainline taps and re-insert
    // the incoming list. MainlineTap is mainline-by-table — no
    // discriminator predicate needed (the legacy `branchId IS NULL`
    // filter is implicit in the table choice).
    await tx.mainlineTap.deleteMany({ where: { entryId } });
    for (const t of taps) {
      await tx.mainlineTap.create({
        data: {
          entryId,
          submissionId,
          projectId,
          propertyId: t.propertyId,
          building: t.building,
          lateralId: t.lateralId,
          location: t.location,
          obligationLevel: t.obligationLevel,
        },
      });
    }
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/**
 * Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 * detection on the PATCH path. Relocated from the detail route so
 * `makeEntryDetailRoutes` stays type-agnostic — each entry type owns the
 * shape of its own snapshot.
 */
export async function mainlineInspectionSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow, taps] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.mainlineInspection.findUnique({
      where: { id: entryId },
      select: {
        pipeSystem: true,
        fromType: true,
        fromId: true,
        toType: true,
        toId: true,
        direction: true,
        isContinuation: true,
        distance: true,
        resultCode: true,
        depthFrom: true,
        depthTo: true,
        visualOnly: true,
      },
    }),
    client.mainlineTap.findMany({
      where: { entryId },
      select: {
        propertyId: true,
        building: true,
        lateralId: true,
        location: true,
        obligationLevel: true,
      },
      orderBy: mainlineTapOrder,
    }),
  ]);

  const tapsSnapshot: MainlineTapInput[] = taps.map((t) => ({
    propertyId: t.propertyId,
    building: t.building,
    lateralId: t.lateralId,
    location: t.location,
    obligationLevel: t.obligationLevel,
  }));

  return {
    "base.notes": baseRow?.notes ?? null,
    "mainlineInspection.pipeSystem": childRow?.pipeSystem,
    "mainlineInspection.fromType": childRow?.fromType,
    "mainlineInspection.fromId": childRow?.fromId,
    "mainlineInspection.toType": childRow?.toType,
    "mainlineInspection.toId": childRow?.toId,
    "mainlineInspection.direction": childRow?.direction,
    "mainlineInspection.isContinuation": childRow?.isContinuation,
    "mainlineInspection.distance": childRow?.distance,
    "mainlineInspection.resultCode": childRow?.resultCode,
    "mainlineInspection.depthFrom": childRow?.depthFrom,
    "mainlineInspection.depthTo": childRow?.depthTo,
    "mainlineInspection.visualOnly": childRow?.visualOnly,
    "mainlineInspection.taps": tapsSnapshot,
  };
}
