/**
 * PATCH + DELETE for the resolution tier of action entries migrated onto
 * `makeEntryDetailRoutes`: lateral/branch cleanings, lateral/branch
 * cleanout-installs, and lateral/branch/mainline jettings — the final 7 of the
 * 20 entry types. Same table-driven shape as the earlier batches; each case
 * exercises conflict detection (matching + stale `from`), the audited update,
 * and the audited hard-delete against its own relocated `*Snapshot`.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import {
  AccessPointType,
  CleaningMethod,
  EventAction,
  PipeSystem,
  ResultCode,
} from "@/lib/enum-metadata";
import { resolveProperty } from "@/lib/submissions/entries/shared";
import { createLateralCleaning } from "@/lib/submissions/entries/lateral-cleaning";
import { createBranchCleaning } from "@/lib/submissions/entries/branch-cleaning";
import { createLateralCleanoutInstall } from "@/lib/submissions/entries/lateral-cleanout-install";
import { createBranchCleanoutInstall } from "@/lib/submissions/entries/branch-cleanout-install";
import { createLateralJetting } from "@/lib/submissions/entries/lateral-jetting";
import { createBranchJetting } from "@/lib/submissions/entries/branch-jetting";
import { createMainlineJetting } from "@/lib/submissions/entries/mainline-jetting";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission, addr } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import * as lateralCleaningRoute from "@/app/api/submissions/[id]/lateral-cleanings/[entryId]/route";
import * as branchCleaningRoute from "@/app/api/submissions/[id]/branch-cleanings/[entryId]/route";
import * as lateralCleanoutInstallRoute from "@/app/api/submissions/[id]/lateral-cleanout-installs/[entryId]/route";
import * as branchCleanoutInstallRoute from "@/app/api/submissions/[id]/branch-cleanout-installs/[entryId]/route";
import * as lateralJettingRoute from "@/app/api/submissions/[id]/lateral-jettings/[entryId]/route";
import * as branchJettingRoute from "@/app/api/submissions/[id]/branch-jettings/[entryId]/route";
import * as mainlineJettingRoute from "@/app/api/submissions/[id]/mainline-jettings/[entryId]/route";

interface DetailRoute {
  PATCH: (
    req: NextRequest,
    seg: { params: Promise<{ id: string; entryId: string }> },
  ) => Promise<Response>;
  DELETE: (
    req: NextRequest,
    seg: { params: Promise<{ id: string; entryId: string }> },
  ) => Promise<Response>;
}

interface Case {
  name: string;
  route: DetailRoute;
  make: () => Promise<{ submissionId: number; entryId: number }>;
  patchKey: string;
  current: unknown;
  next: unknown;
  readField: (entryId: number) => Promise<unknown>;
}

async function base(): Promise<{ submissionId: number; projectId: number }> {
  const world = await buildBaselineWorld(prisma);
  const sub = await makeSubmission(prisma, world);
  return { submissionId: sub.id, projectId: sub.projectId };
}

const cases: Case[] = [
  {
    name: "lateral-cleanings",
    route: lateralCleaningRoute,
    patchKey: "lateralCleaning.lateralId",
    current: "L1",
    next: "L2",
    make: async () => {
      const { submissionId, projectId } = await base();
      const propertyId = await resolveProperty(prisma, projectId, addr("123"));
      const entryId = await createLateralCleaning(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          propertyId,
          lateralId: "L1",
          cleaningMethod: CleaningMethod.bladder,
          resultCode: ResultCode.success,
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.lateralCleaning
        .findUnique({ where: { id }, select: { lateralId: true } })
        .then((r) => r?.lateralId),
  },
  {
    name: "branch-cleanings",
    route: branchCleaningRoute,
    patchKey: "branchCleaning.branchId",
    current: "B1",
    next: "B2",
    make: async () => {
      const { submissionId, projectId } = await base();
      const propertyId = await resolveProperty(prisma, projectId, addr("123"));
      const entryId = await createBranchCleaning(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          propertyId,
          lateralId: "L1",
          branchId: "B1",
          cleaningMethod: CleaningMethod.bladder,
          resultCode: ResultCode.success,
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.branchCleaning
        .findUnique({ where: { id }, select: { branchId: true } })
        .then((r) => r?.branchId),
  },
  {
    name: "lateral-cleanout-installs",
    route: lateralCleanoutInstallRoute,
    patchKey: "lateralCleanoutInstall.installLocation",
    current: "front yard",
    next: "back yard",
    make: async () => {
      const { submissionId, projectId } = await base();
      const propertyId = await resolveProperty(prisma, projectId, addr("123"));
      const entryId = await createLateralCleanoutInstall(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          propertyId,
          lateralId: "L1",
          installLocation: "front yard",
          depth: 36,
          materials: "PVC",
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.lateralCleanoutInstall
        .findUnique({ where: { id }, select: { installLocation: true } })
        .then((r) => r?.installLocation),
  },
  {
    name: "branch-cleanout-installs",
    route: branchCleanoutInstallRoute,
    patchKey: "branchCleanoutInstall.installLocation",
    current: "front yard",
    next: "back yard",
    make: async () => {
      const { submissionId, projectId } = await base();
      const propertyId = await resolveProperty(prisma, projectId, addr("123"));
      const entryId = await createBranchCleanoutInstall(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          propertyId,
          lateralId: "L1",
          branchId: "B1",
          installLocation: "front yard",
          depth: 36,
          materials: "PVC",
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.branchCleanoutInstall
        .findUnique({ where: { id }, select: { installLocation: true } })
        .then((r) => r?.installLocation),
  },
  {
    name: "lateral-jettings",
    route: lateralJettingRoute,
    patchKey: "lateralJetting.passes",
    current: 2,
    next: 3,
    make: async () => {
      const { submissionId, projectId } = await base();
      const propertyId = await resolveProperty(prisma, projectId, addr("123"));
      const entryId = await createLateralJetting(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          propertyId,
          lateralId: "L1",
          passes: 2,
          plugUsed: false,
          resultCode: ResultCode.success,
          pressurePsi: null,
          flowGpm: null,
          nozzleHead: null,
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.lateralJetting
        .findUnique({ where: { id }, select: { passes: true } })
        .then((r) => r?.passes),
  },
  {
    name: "branch-jettings",
    route: branchJettingRoute,
    patchKey: "branchJetting.passes",
    current: 2,
    next: 3,
    make: async () => {
      const { submissionId, projectId } = await base();
      const propertyId = await resolveProperty(prisma, projectId, addr("123"));
      const entryId = await createBranchJetting(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          propertyId,
          lateralId: "L1",
          branchId: "B1",
          passes: 2,
          plugUsed: false,
          resultCode: ResultCode.success,
          pressurePsi: null,
          flowGpm: null,
          nozzleHead: null,
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.branchJetting
        .findUnique({ where: { id }, select: { passes: true } })
        .then((r) => r?.passes),
  },
  {
    name: "mainline-jettings",
    route: mainlineJettingRoute,
    patchKey: "mainlineJetting.passes",
    current: 2,
    next: 3,
    make: async () => {
      const { submissionId, projectId } = await base();
      const entryId = await createMainlineJetting(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          pipeSystem: PipeSystem.sewer,
          fromType: AccessPointType.MH,
          fromId: "MH1",
          toType: AccessPointType.MH,
          toId: "MH2",
          passes: 2,
          plugUsed: false,
          resultCode: ResultCode.success,
          pressurePsi: null,
          flowGpm: null,
          nozzleHead: null,
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.mainlineJetting
        .findUnique({ where: { id }, select: { passes: true } })
        .then((r) => r?.passes),
  },
];

function call(
  route: DetailRoute,
  method: "PATCH" | "DELETE",
  submissionId: number,
  entryId: number,
  body: unknown,
  cookie: string,
): Promise<Response> {
  const headers: Record<string, string> = {
    "x-request-id": "req_test0000000000000000000000",
    "content-type": "application/json",
    cookie,
  };
  const req = new NextRequest(`http://localhost/api/submissions/${submissionId}/x/${entryId}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const seg = { params: Promise.resolve({ id: String(submissionId), entryId: String(entryId) }) };
  return method === "DELETE" ? route.DELETE(req, seg) : route.PATCH(req, seg);
}

describe.each(cases)("$name detail (makeEntryDetailRoutes)", (c) => {
  it("applies a field patch (matching from) and audits an update", async () => {
    const { submissionId, entryId } = await c.make();
    const { cookie } = await loginAs("manager");
    const res = await call(
      c.route,
      "PATCH",
      submissionId,
      entryId,
      { patches: { [c.patchKey]: { from: c.current, to: c.next } } },
      cookie,
    );
    expect(res.status).toBe(200);
    expect(await c.readField(entryId)).toEqual(c.next);
    const ev = await prisma.event.findFirst({
      where: { action: EventAction.submission_entry_updated, targetId: entryId },
    });
    expect(ev).not.toBeNull();
  });

  it("409s on a stale baseline (the relocated snapshot drives conflict detection)", async () => {
    const { submissionId, entryId } = await c.make();
    const { cookie } = await loginAs("manager");
    const res = await call(
      c.route,
      "PATCH",
      submissionId,
      entryId,
      { patches: { [c.patchKey]: { from: "STALE — never the real value", to: c.next } } },
      cookie,
    );
    expect(res.status).toBe(409);
  });

  it("hard-deletes the row and audits", async () => {
    const { submissionId, entryId } = await c.make();
    const { cookie } = await loginAs("manager");
    const res = await call(c.route, "DELETE", submissionId, entryId, undefined, cookie);
    expect(res.status).toBe(204);
    expect(await prisma.submissionEntry.findUnique({ where: { id: entryId } })).toBeNull();
    const ev = await prisma.event.findFirst({
      where: { action: EventAction.submission_entry_deleted, targetId: entryId },
    });
    expect(ev).not.toBeNull();
  });
});
