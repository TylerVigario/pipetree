/**
 * Typed domain builders for tests. Layer over the baseline world from
 * `world.ts` to compose the specific scenario each test asserts against.
 *
 * Factories take `tx` as their first argument and forward to the typed
 * `createX` functions in `src/lib/submissions/entries/` so writes go
 * through the same code path as production. No mocks, no shortcuts.
 */

import {
  AccessPointType,
  BranchTapObligationLevel,
  Direction,
  PipeSystem,
  ResultCode,
  SubmissionStatus,
  TapObligationLevel,
} from "@/lib/enum-metadata";
import { resolveProperty, type AddressInput } from "@/lib/submissions/entries/shared";
import { createMainlineInspection } from "@/lib/submissions/entries/mainline-inspection";
import { createLateralInspection } from "@/lib/submissions/entries/lateral-inspection";
import { createBranchInspection } from "@/lib/submissions/entries/branch-inspection";
import type { BaselineWorld } from "./world";
import type { PrismaTx } from "./db";

export interface SubmissionRef {
  id: number;
  userId: number;
  projectId: number;
  date: Date;
}

export interface AccessPoint {
  type: AccessPointType;
  id: string;
}

export interface MainlineTapOpts {
  address: AddressInput;
  /** Building this tap anchors at; explicit null OK. */
  building: string | null;
  lateralId: string;
  location: number;
  obligationLevel?: TapObligationLevel;
}

export interface MakeMainlineRunOpts {
  from?: AccessPoint;
  to?: AccessPoint;
  distance: number;
  taps?: MainlineTapOpts[];
  pipeSystem?: PipeSystem;
  isContinuation?: boolean;
  resultCode?: ResultCode;
  sortOrder?: number;
  notes?: string | null;
  createdAt?: Date;
}

// Required fields are scenario-defining: a test asserting `complete`
// implicitly relies on `to: AccessPointType.F` being a real terminal, so the locator
// is load-bearing and must be in the test, not buried in a default.
// Optional fields are happy-path noise tests rarely care about.
export interface MakeLateralRunOpts {
  address: AddressInput;
  /** Building this lateral serves at the property; explicit null OK. */
  building: string | null;
  /** Locator endpoints — required so each test states its scenario. */
  from: AccessPoint;
  to: AccessPoint;
  distance: number;
  lateralId?: string;
  pipeSystem?: PipeSystem;
  isContinuation?: boolean;
  resultCode?: ResultCode;
  sortOrder?: number;
  notes?: string | null;
  createdAt?: Date;
  branches?: Array<{
    address: AddressInput;
    /** Destination building of the branch tap; explicit null OK. */
    building: string | null;
    branchId: string;
    location: number;
    /** Defaults to BranchTapObligationLevel.requested. */
    branchObligationLevel?: BranchTapObligationLevel;
  }>;
}

export interface MakeBranchRunOpts {
  address: AddressInput;
  /** Destination building of the branch; explicit null OK. */
  building: string | null;
  lateralId: string;
  branchId: string;
  /** Locator endpoints — required so each test states its scenario. */
  from: AccessPoint;
  to: AccessPoint;
  distance: number;
  pipeSystem?: PipeSystem;
  isContinuation?: boolean;
  resultCode?: ResultCode;
  sortOrder?: number;
  notes?: string | null;
  createdAt?: Date;
  /** Sub-branches discovered during this branch inspection. The
   *  data model supports branch-of-a-branch chains; each sub-branch
   *  carries its own destination address (which may differ from the
   *  parent — cross-address sub-branch case). */
  branches?: Array<{
    address: AddressInput;
    /** Destination building of the sub-branch tap; explicit null OK. */
    building: string | null;
    branchId: string;
    location: number;
    /** Defaults to BranchTapObligationLevel.requested. */
    branchObligationLevel?: BranchTapObligationLevel;
  }>;
}

/**
 * Convenience: build an `AddressInput` for a `Spec Way`-style test address.
 * Tests that need cross-address scenarios pass an explicit `streetName`.
 *
 * `building` is no longer part of the address — pass it as a sibling on
 * the inspection / tap factory call instead (see `MakeLateralRunOpts.building`,
 * `MainlineTapOpts.building`, etc).
 */
export function addr(houseNumber: string, opts: Partial<AddressInput> = {}): AddressInput {
  return {
    houseNumber,
    streetName: opts.streetName ?? "Spec Way",
    placeId: opts.placeId ?? null,
    latitude: opts.latitude ?? 0,
    longitude: opts.longitude ?? 0,
  };
}

let submissionDateCursor = 0;
function nextSubmissionDate(): Date {
  // Step by whole calendar days: `workDate` is `@db.Date`, and
  // `@@unique([workDate, userId, projectId])` is day-granular — a sub-day step
  // would collapse to the same day and collide. UTC-midnight is the clean
  // calendar-day value the column round-trips.
  submissionDateCursor += 1;
  return new Date(Date.UTC(2026, 0, submissionDateCursor));
}

export async function makeSubmission(
  tx: PrismaTx,
  world: BaselineWorld,
  opts: { date?: Date; notes?: string | null } = {},
): Promise<SubmissionRef> {
  const date = opts.date ?? nextSubmissionDate();
  const submission = await tx.submission.create({
    data: {
      workDate: date,
      userId: world.userId,
      truckId: world.truckId,
      projectId: world.projectId,
      status: SubmissionStatus.submitted,
      notes: opts.notes ?? null,
    },
  });
  return {
    id: submission.id,
    userId: world.userId,
    projectId: world.projectId,
    date,
  };
}

let entryCreatedAtCursor = 0;
function nextCreatedAt(): Date {
  entryCreatedAtCursor += 1;
  return new Date(Date.UTC(2026, 0, 1, 0, entryCreatedAtCursor));
}

export async function makeMainlineRun(
  tx: PrismaTx,
  sub: SubmissionRef,
  opts: MakeMainlineRunOpts,
): Promise<{ id: number }> {
  const taps = [];
  for (const t of opts.taps ?? []) {
    taps.push({
      propertyId: await resolveProperty(tx, sub.projectId, t.address),
      building: t.building,
      lateralId: t.lateralId,
      location: t.location,
      obligationLevel: t.obligationLevel ?? TapObligationLevel.full,
    });
  }
  const id = await createMainlineInspection(tx, {
    submissionId: sub.id,
    projectId: sub.projectId,
    sortOrder: opts.sortOrder ?? 0,
    notes: opts.notes ?? null,
    createdAt: opts.createdAt ?? nextCreatedAt(),
    input: {
      pipeSystem: opts.pipeSystem ?? PipeSystem.sewer,
      fromType: opts.from?.type ?? AccessPointType.MH,
      fromId: opts.from?.id ?? "100",
      toType: opts.to?.type ?? AccessPointType.MH,
      toId: opts.to?.id ?? "101",
      direction: Direction.upstream,
      isContinuation: opts.isContinuation ?? false,
      distance: opts.distance,
      resultCode: opts.resultCode ?? ResultCode.success,
      depthFrom: null,
      depthTo: null,
      visualOnly: false,
      taps,
    },
  });
  return { id };
}

export async function makeLateralRun(
  tx: PrismaTx,
  sub: SubmissionRef,
  opts: MakeLateralRunOpts,
): Promise<{ id: number }> {
  const propertyId = await resolveProperty(tx, sub.projectId, opts.address);
  const branches = [];
  for (const b of opts.branches ?? []) {
    branches.push({
      propertyId: await resolveProperty(tx, sub.projectId, b.address),
      building: b.building,
      branchId: b.branchId,
      location: b.location,
      branchObligationLevel: b.branchObligationLevel ?? BranchTapObligationLevel.requested,
    });
  }
  const id = await createLateralInspection(tx, {
    submissionId: sub.id,
    projectId: sub.projectId,
    sortOrder: opts.sortOrder ?? 0,
    notes: opts.notes ?? null,
    createdAt: opts.createdAt ?? nextCreatedAt(),
    input: {
      propertyId,
      building: opts.building,
      lateralId: opts.lateralId ?? "L1",
      pipeSystem: opts.pipeSystem ?? PipeSystem.sewer,
      fromType: opts.from.type,
      fromId: opts.from.id,
      toType: opts.to.type,
      toId: opts.to.id,
      direction: Direction.upstream,
      isContinuation: opts.isContinuation ?? false,
      distance: opts.distance,
      resultCode: opts.resultCode ?? ResultCode.success,
      depthFrom: null,
      depthTo: null,
      visualOnly: false,
      permissionRequired: false,
      branches,
    },
  });
  return { id };
}

export async function makeBranchRun(
  tx: PrismaTx,
  sub: SubmissionRef,
  opts: MakeBranchRunOpts,
): Promise<{ id: number }> {
  const propertyId = await resolveProperty(tx, sub.projectId, opts.address);
  const branches = [];
  for (const b of opts.branches ?? []) {
    branches.push({
      propertyId: await resolveProperty(tx, sub.projectId, b.address),
      building: b.building,
      branchId: b.branchId,
      location: b.location,
      branchObligationLevel: b.branchObligationLevel ?? BranchTapObligationLevel.requested,
    });
  }
  const id = await createBranchInspection(tx, {
    submissionId: sub.id,
    projectId: sub.projectId,
    sortOrder: opts.sortOrder ?? 0,
    notes: opts.notes ?? null,
    createdAt: opts.createdAt ?? nextCreatedAt(),
    input: {
      propertyId,
      building: opts.building,
      lateralId: opts.lateralId,
      branchId: opts.branchId,
      pipeSystem: opts.pipeSystem ?? PipeSystem.sewer,
      fromType: opts.from.type,
      fromId: opts.from.id,
      toType: opts.to.type,
      toId: opts.to.id,
      direction: Direction.upstream,
      isContinuation: opts.isContinuation ?? false,
      distance: opts.distance,
      resultCode: opts.resultCode ?? ResultCode.success,
      depthFrom: null,
      depthTo: null,
      visualOnly: false,
      permissionRequired: false,
      branches,
    },
  });
  return { id };
}
