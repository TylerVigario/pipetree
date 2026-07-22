import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import { AccessPointType, Direction, EntryType, PipeSystem, ResultCode } from "@/lib/enum-metadata";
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
import { BranchTapInput, branchTapInputSchema } from "./lateral-inspection";

// ============================================================================
// Shapes
// ============================================================================

export interface BranchInspectionInput {
  propertyId: number;
  /** Destination building this branch serves. Independent of any
   *  parent lateral's building. Lives on the BranchInspection row,
   *  not on Property. */
  building: string | null;
  lateralId: string;
  branchId: string;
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
  /** Sub-branches discovered during this branch inspection. Same
   *  shape as branch taps on a lateral; each tap.lateralId carries
   *  the chain's original lateral (this branch's `lateralId`), and
   *  branchId is a new flat-per-Property id. The data model and
   *  query layer treat taps owned by a branch inspection identically
   *  to taps owned by a lateral inspection — see
   *  docs/pipe-tree/addresses-laterals-branches.md "Branch tap" and
   *  docs/entry/access-point-scoping.md. */
  branches: BranchTapInput[];
}

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const branchInspectionInputSchema = z
  .object({
    propertyId: z.number().int().positive(),
    building: buildingFieldSchema,
    lateralId: z.string().min(1),
    branchId: z.string().min(1),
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
  .superRefine(refineAccessPointPair) satisfies z.ZodType<BranchInspectionInput>;

export const branchInspectionCreateSchema = basePostWireSchema
  .extend({ branchInspection: branchInspectionInputSchema })
  .superRefine((val, ctx) => {
    refineResultNotes(val.notes, val.branchInspection.resultCode, ctx);
  });

export const branchInspectionPatchSchema = z
  .object({
    patches: patchesSchema,
  })
  .superRefine((val, ctx) => refineSewerOnlyPipeSystem(val.patches, ctx));

// ============================================================================
// Read include + type
// ============================================================================

/** Stable branch ordering — `location` isn't unique per entry, so a
 *  tiebreaker keeps the read include and the conflict snapshot positionally
 *  consistent (else PATCH conflict detection on the branches array
 *  false-positives on ties). Shared by both. */
const branchTapOrder: Prisma.BranchTapOrderByWithRelationInput[] = [
  { location: "asc" },
  { id: "asc" },
];

export const branchInspectionReadInclude = {
  property: true,
  entry: {
    include: {
      ...baseEntryInclude,
      branchTaps: {
        orderBy: branchTapOrder,
        include: { property: true },
      },
    },
  },
} as const satisfies Prisma.BranchInspectionInclude;

export type BranchInspectionRead = Prisma.BranchInspectionGetPayload<{
  include: typeof branchInspectionReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createBranchInspection(
  tx: PrismaTx,
  args: BaseCreateFields & { input: BranchInspectionInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.branch_inspection,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.branchInspection.create({
    data: {
      id: entry.id,
      propertyId: input.propertyId,
      building: input.building,
      lateralId: input.lateralId,
      branchId: input.branchId,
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

  // Sub-branch taps. tap.lateralId carries the chain's original
  // lateral (this branch's `lateralId`), not the parent branch's
  // branchId — the lateralId column always points at the L* the
  // chain ultimately tees off.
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

export async function updateBranchInspection(
  tx: PrismaTx,
  args: {
    entryId: number;
    submissionId: number;
    projectId: number;
    base?: BasePatchFields;
    child?: Partial<Omit<BranchInspectionInput, "branches">>;
    branches?: BranchTapInput[];
  },
): Promise<void> {
  const { entryId, submissionId, projectId, base, child, branches } = args;

  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.branchInspection.update({ where: { id: entryId }, data: child });
  }
  if (branches !== undefined) {
    const parentLateralId =
      child?.lateralId ??
      (
        await tx.branchInspection.findUniqueOrThrow({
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
 * detection on the PATCH path. The wholesale-replace
 * branches array is ordered to match the read include.
 */
export async function branchInspectionSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow, branchTaps] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.branchInspection.findUnique({
      where: { id: entryId },
      select: {
        propertyId: true,
        building: true,
        lateralId: true,
        branchId: true,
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
      orderBy: branchTapOrder,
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
    "branchInspection.propertyId": childRow?.propertyId,
    "branchInspection.building": childRow?.building,
    "branchInspection.lateralId": childRow?.lateralId,
    "branchInspection.branchId": childRow?.branchId,
    "branchInspection.pipeSystem": childRow?.pipeSystem,
    "branchInspection.fromType": childRow?.fromType,
    "branchInspection.fromId": childRow?.fromId,
    "branchInspection.toType": childRow?.toType,
    "branchInspection.toId": childRow?.toId,
    "branchInspection.direction": childRow?.direction,
    "branchInspection.isContinuation": childRow?.isContinuation,
    "branchInspection.distance": childRow?.distance,
    "branchInspection.resultCode": childRow?.resultCode,
    "branchInspection.depthFrom": childRow?.depthFrom,
    "branchInspection.depthTo": childRow?.depthTo,
    "branchInspection.visualOnly": childRow?.visualOnly,
    "branchInspection.permissionRequired": childRow?.permissionRequired,
    "branchInspection.branches": branches,
  };
}
