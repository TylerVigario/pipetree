import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import {
  AccessPointType,
  BranchTapObligationLevel,
  Direction,
  EntryType,
  PipeSystem,
  ResultCode,
} from "@/lib/enum-metadata";
import { patchesSchema, refineSewerOnlyPipeSystem } from "@/lib/submissions/patches";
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

/** Branch tap discovered during a lateral (or branch) inspection.
 *  The `address` may differ from the parent inspection's — that's
 *  the cross-address branch case; same Property row as the matching
 *  address-bearing entry at the destination. `building` is the
 *  destination building qualifier and lives on the BranchTap row,
 *  not the Property; see docs/pipe-tree/addresses-laterals-branches.md
 *  Rule 5. */
export interface BranchTapInput {
  propertyId: number;
  building: string | null;
  branchId: string;
  /** Footage along the parent pipe run. */
  location: number;
  /** `requested` (default — branch must be traced) vs `not_requested`
   *  (operator flagged out-of-scope; excluded from full-trace + roster).
   *  See docs/pipe-tree/addresses-topology-completeness.md
   *  § "Branch tap obligation". */
  branchObligationLevel: BranchTapObligationLevel;
}

export interface LateralInspectionInput {
  propertyId: number;
  /** Building this lateral serves at the address. Lives on the
   *  LateralInspection row (not on Property) — multi-building lots
   *  share one Property and disambiguate per-row. */
  building: string | null;
  lateralId: string;
  pipeSystem: PipeSystem;
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
  direction: Direction;
  isContinuation: boolean;
  distance: number;
  resultCode: ResultCode;
  depthFrom: number | null;
  depthTo: number | null;
  /** Surface-only inspection — no crawler or push camera was run.
   *  Distance still measured (walk wheel); result + access points are
   *  operator judgment. See docs/entry/visual-inspection-mode.md. */
  visualOnly: boolean;
  /** Did the operator have to gain permission to reach the property
   *  access point (locked gate, fenced yard, backyard)? Default false =
   *  open access; the operator flags only the exception. */
  permissionRequired: boolean;
  branches: BranchTapInput[];
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

/** Branch tap schema — exported for lateral AND branch inspection
 *  patch schemas to reference. Owned by lateral-inspection.ts since
 *  that's where the concept originates (branch taps discovered
 *  during a lateral run). */
export const branchTapInputSchema = z.object({
  propertyId: z.number().int().positive(),
  building: buildingFieldSchema,
  branchId: z.string().min(1),
  location: z.number(),
  branchObligationLevel: z.nativeEnum(BranchTapObligationLevel),
}) satisfies z.ZodType<BranchTapInput>;

const lateralInspectionInputSchema = z
  .object({
    propertyId: z.number().int().positive(),
    building: buildingFieldSchema,
    lateralId: z.string().min(1),
    pipeSystem: z.literal(PipeSystem.sewer),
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
    permissionRequired: z.boolean(),
    branches: z.array(branchTapInputSchema),
  })
  .superRefine(refineAccessPointPair) satisfies z.ZodType<LateralInspectionInput>;

export const lateralInspectionCreateSchema = basePostWireSchema
  .extend({ lateralInspection: lateralInspectionInputSchema })
  .superRefine((val, ctx) => {
    refineResultNotes(val.notes, val.lateralInspection.resultCode, ctx);
  });

export const lateralInspectionPatchSchema = z
  .object({
    patches: patchesSchema,
  })
  .superRefine((val, ctx) => refineSewerOnlyPipeSystem(val.patches, ctx));

// ============================================================================
// Read include + type
// ============================================================================

/** Stable branch ordering — `location` isn't unique per entry, so a
 *  tiebreaker keeps the read include and the conflict snapshot positionally
 *  consistent (else PATCH conflict detection on the wholesale-replace
 *  branches array false-positives on ties). Shared by both. */
const lateralBranchOrder: Prisma.BranchTapOrderByWithRelationInput[] = [
  { location: "asc" },
  { id: "asc" },
];

export const lateralInspectionReadInclude = {
  property: true,
  entry: {
    include: {
      ...baseEntryInclude,
      branchTaps: {
        orderBy: lateralBranchOrder,
        include: { property: true },
      },
    },
  },
} as const satisfies Prisma.LateralInspectionInclude;

export type LateralInspectionRead = Prisma.LateralInspectionGetPayload<{
  include: typeof lateralInspectionReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createLateralInspection(
  tx: PrismaTx,
  args: BaseCreateFields & { input: LateralInspectionInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.lateral_inspection,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.lateralInspection.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      building: input.building,
      lateralId: input.lateralId,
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
      permissionRequired: input.permissionRequired,
    },
  });

  for (const b of input.branches) {
    await tx.branchTap.create({
      data: {
        entryId: entry.id,
        submissionId,
        projectId,
        propertyId: b.propertyId,
        building: b.building,
        lateralId: input.lateralId,
        branchId: b.branchId,
        location: b.location,
        branchObligationLevel: b.branchObligationLevel,
      },
    });
  }

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateLateralInspection(
  tx: PrismaTx,
  args: {
    entryId: number;
    submissionId: number;
    projectId: number;
    base?: BasePatchFields;
    child?: Partial<Omit<LateralInspectionInput, "branches">>;
    branches?: BranchTapInput[];
  },
): Promise<void> {
  const { entryId, submissionId, projectId, base, child, branches } = args;

  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  const childData: Record<string, unknown> = { ...(child ?? {}) };
  if (Object.keys(childData).length > 0) {
    await tx.lateralInspection.update({ where: { id: entryId }, data: childData });
  }
  if (branches !== undefined) {
    const parentLateralId =
      child?.lateralId ??
      (
        await tx.lateralInspection.findUniqueOrThrow({
          where: { id: entryId },
          select: { lateralId: true },
        })
      ).lateralId;
    await tx.branchTap.deleteMany({ where: { entryId } });
    for (const b of branches) {
      await tx.branchTap.create({
        data: {
          entryId,
          submissionId,
          projectId,
          propertyId: b.propertyId,
          building: b.building,
          lateralId: parentLateralId,
          branchId: b.branchId,
          location: b.location,
          branchObligationLevel: b.branchObligationLevel,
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
 * detection on the PATCH path. Wholesale-replace
 * branches array is ordered to match the read include.
 */
export async function lateralInspectionSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow, branchTaps] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.lateralInspection.findUnique({
      where: { id: entryId },
      select: {
        propertyId: true,
        building: true,
        lateralId: true,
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
        permissionRequired: true,
      },
    }),
    client.branchTap.findMany({
      where: { entryId },
      select: {
        propertyId: true,
        building: true,
        branchId: true,
        location: true,
        branchObligationLevel: true,
      },
      orderBy: lateralBranchOrder,
    }),
  ]);

  const branches: BranchTapInput[] = branchTaps.map((t) => ({
    propertyId: t.propertyId,
    building: t.building,
    branchId: t.branchId,
    location: t.location,
    branchObligationLevel: t.branchObligationLevel,
  }));

  return {
    "base.notes": baseRow?.notes ?? null,
    "lateralInspection.propertyId": childRow?.propertyId,
    "lateralInspection.building": childRow?.building,
    "lateralInspection.lateralId": childRow?.lateralId,
    "lateralInspection.pipeSystem": childRow?.pipeSystem,
    "lateralInspection.fromType": childRow?.fromType,
    "lateralInspection.fromId": childRow?.fromId,
    "lateralInspection.toType": childRow?.toType,
    "lateralInspection.toId": childRow?.toId,
    "lateralInspection.direction": childRow?.direction,
    "lateralInspection.isContinuation": childRow?.isContinuation,
    "lateralInspection.distance": childRow?.distance,
    "lateralInspection.resultCode": childRow?.resultCode,
    "lateralInspection.depthFrom": childRow?.depthFrom,
    "lateralInspection.depthTo": childRow?.depthTo,
    "lateralInspection.visualOnly": childRow?.visualOnly,
    "lateralInspection.permissionRequired": childRow?.permissionRequired,
    "lateralInspection.branches": branches,
  };
}
