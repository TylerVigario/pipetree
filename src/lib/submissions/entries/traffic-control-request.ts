import { Prisma } from "@generated/prisma/client";
import { z } from "zod";
import { AccessPointType, EntryType, PipeSystem } from "@/lib/enum-metadata";
import { patchesSchema } from "@/lib/submissions/patches";
import {
  BaseCreateFields,
  BasePatchFields,
  PrismaTx,
  basePostWireSchema,
  baseEntryInclude,
  refineSingleAccessPoint,
  touchEntry,
} from "./shared";

// ============================================================================
// Shapes
// ============================================================================

export interface TrafficControlRequestInput {
  pipeSystem: PipeSystem;
  /** Single access point — TC scopes to one manhole / catch basin,
   *  not a from/to segment. */
  accessType: AccessPointType;
  accessId: string;
  reason: string;
}

export type TrafficControlRequestPatch = Partial<TrafficControlRequestInput>;

// ============================================================================
// Zod schemas — wire validation for POST + PATCH
// ============================================================================

const trafficControlRequestInputSchema = z
  .object({
    pipeSystem: z.nativeEnum(PipeSystem),
    accessType: z.nativeEnum(AccessPointType),
    accessId: z.string(),
    reason: z.string().min(1),
  })
  .superRefine(refineSingleAccessPoint) satisfies z.ZodType<TrafficControlRequestInput>;

export const trafficControlRequestCreateSchema = basePostWireSchema.extend({
  trafficControlRequest: trafficControlRequestInputSchema,
});

export const trafficControlRequestPatchSchema = z.object({
  patches: patchesSchema,
});

// ============================================================================
// Read include + type
// ============================================================================

export const trafficControlRequestReadInclude = {
  entry: { include: baseEntryInclude },
} as const satisfies Prisma.TrafficControlRequestInclude;

export type TrafficControlRequestRead = Prisma.TrafficControlRequestGetPayload<{
  include: typeof trafficControlRequestReadInclude;
}>;

// ============================================================================
// Create
// ============================================================================

export async function createTrafficControlRequest(
  tx: PrismaTx,
  args: BaseCreateFields & { input: TrafficControlRequestInput },
): Promise<number> {
  const { submissionId, projectId, sortOrder, notes, createdAt, input } = args;

  const entry = await tx.submissionEntry.create({
    data: {
      submissionId,
      projectId,
      entryType: EntryType.traffic_control_request,
      sortOrder,
      notes,
      ...(createdAt ? { createdAt } : {}),
    },
  });

  await tx.trafficControlRequest.create({
    data: {
      id: entry.id,
      pipeSystem: input.pipeSystem,
      accessType: input.accessType,
      accessId: input.accessId,
      reason: input.reason,
    },
  });

  return entry.id;
}

// ============================================================================
// Update
// ============================================================================

export async function updateTrafficControlRequest(
  tx: PrismaTx,
  args: { entryId: number; base?: BasePatchFields; child?: TrafficControlRequestPatch },
): Promise<void> {
  const { entryId, base, child } = args;
  if (base && Object.keys(base).length > 0) {
    await tx.submissionEntry.update({ where: { id: entryId }, data: base });
  }
  if (child && Object.keys(child).length > 0) {
    await tx.trafficControlRequest.update({ where: { id: entryId }, data: child });
  }
  await touchEntry(tx, entryId);
}

// ============================================================================
// Conflict snapshot (PATCH field-level optimistic locking)
// ============================================================================

/** Current `{ "<bucket>.<field>": value }` snapshot for field-level conflict
 *  detection on the PATCH path. */
export async function trafficControlRequestSnapshot(
  client: PrismaTx,
  entryId: number,
): Promise<Record<string, unknown>> {
  const [baseRow, childRow] = await Promise.all([
    client.submissionEntry.findUnique({ where: { id: entryId }, select: { notes: true } }),
    client.trafficControlRequest.findUnique({
      where: { id: entryId },
      select: { pipeSystem: true, accessType: true, accessId: true, reason: true },
    }),
  ]);

  return {
    "base.notes": baseRow?.notes ?? null,
    "trafficControlRequest.pipeSystem": childRow?.pipeSystem,
    "trafficControlRequest.accessType": childRow?.accessType,
    "trafficControlRequest.accessId": childRow?.accessId,
    "trafficControlRequest.reason": childRow?.reason,
  };
}
