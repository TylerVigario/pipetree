/**
 * PATCH + DELETE for the request/access/control tier of action entries
 * migrated onto `makeEntryDetailRoutes`: customer-accesses,
 * traffic-control-requests, the three jetting-requests, and the two
 * cleanout-requests. Same table-driven shape as `action-entries-detail` — the
 * per-type bit typecheck can't verify is each lib's relocated `*Snapshot`, so
 * every case exercises conflict detection (matching + stale `from`), the
 * audited update, and the audited hard-delete against its own snapshot.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import {
  AccessOutcome,
  AccessPointType,
  EventAction,
  PipeSystem,
  SurfaceType,
} from "@/lib/enum-metadata";
import { resolveProperty } from "@/lib/submissions/entries/shared";
import { createCustomerAccess } from "@/lib/submissions/entries/customer-access";
import { createTrafficControlRequest } from "@/lib/submissions/entries/traffic-control-request";
import { createLateralJettingRequest } from "@/lib/submissions/entries/lateral-jetting-request";
import { createBranchJettingRequest } from "@/lib/submissions/entries/branch-jetting-request";
import { createMainlineJettingRequest } from "@/lib/submissions/entries/mainline-jetting-request";
import { createLateralCleanoutRequest } from "@/lib/submissions/entries/lateral-cleanout-request";
import { createBranchCleanoutRequest } from "@/lib/submissions/entries/branch-cleanout-request";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission, addr } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import * as customerAccessRoute from "@/app/api/submissions/[id]/customer-accesses/[entryId]/route";
import * as trafficControlRoute from "@/app/api/submissions/[id]/traffic-control-requests/[entryId]/route";
import * as lateralJettingReqRoute from "@/app/api/submissions/[id]/lateral-jetting-requests/[entryId]/route";
import * as branchJettingReqRoute from "@/app/api/submissions/[id]/branch-jetting-requests/[entryId]/route";
import * as mainlineJettingReqRoute from "@/app/api/submissions/[id]/mainline-jetting-requests/[entryId]/route";
import * as lateralCleanoutReqRoute from "@/app/api/submissions/[id]/lateral-cleanout-requests/[entryId]/route";
import * as branchCleanoutReqRoute from "@/app/api/submissions/[id]/branch-cleanout-requests/[entryId]/route";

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
    name: "customer-accesses",
    route: customerAccessRoute,
    patchKey: "customerAccess.contactName",
    current: "Jane Doe",
    next: "John Smith",
    make: async () => {
      const { submissionId, projectId } = await base();
      const propertyId = await resolveProperty(prisma, projectId, addr("123"));
      const entryId = await createCustomerAccess(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          propertyId,
          attemptTime: "09:30",
          outcome: AccessOutcome.no_answer,
          scheduledReturn: null,
          contactName: "Jane Doe",
          contactPhone: null,
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.customerAccess
        .findUnique({ where: { id }, select: { contactName: true } })
        .then((r) => r?.contactName),
  },
  {
    name: "traffic-control-requests",
    route: trafficControlRoute,
    patchKey: "trafficControlRequest.reason",
    current: "lane closure",
    next: "full road closure",
    make: async () => {
      const { submissionId, projectId } = await base();
      const entryId = await createTrafficControlRequest(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          pipeSystem: PipeSystem.sewer,
          accessType: AccessPointType.MH,
          accessId: "MH1",
          reason: "lane closure",
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.trafficControlRequest
        .findUnique({ where: { id }, select: { reason: true } })
        .then((r) => r?.reason),
  },
  {
    name: "lateral-jetting-requests",
    route: lateralJettingReqRoute,
    patchKey: "lateralJettingRequest.reason",
    current: "roots",
    next: "heavy roots",
    make: async () => {
      const { submissionId, projectId } = await base();
      const propertyId = await resolveProperty(prisma, projectId, addr("123"));
      const entryId = await createLateralJettingRequest(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          propertyId,
          lateralId: "L1",
          pipeSystem: PipeSystem.sewer,
          fromType: AccessPointType.M,
          fromId: "",
          toType: AccessPointType.F,
          toId: "",
          reason: "roots",
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.lateralJettingRequest
        .findUnique({ where: { id }, select: { reason: true } })
        .then((r) => r?.reason),
  },
  {
    name: "branch-jetting-requests",
    route: branchJettingReqRoute,
    patchKey: "branchJettingRequest.reason",
    current: "roots",
    next: "heavy roots",
    make: async () => {
      const { submissionId, projectId } = await base();
      const propertyId = await resolveProperty(prisma, projectId, addr("123"));
      const entryId = await createBranchJettingRequest(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          propertyId,
          lateralId: "L1",
          branchId: "B1",
          pipeSystem: PipeSystem.sewer,
          fromType: AccessPointType.B,
          fromId: "B1",
          toType: AccessPointType.F,
          toId: "",
          reason: "roots",
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.branchJettingRequest
        .findUnique({ where: { id }, select: { reason: true } })
        .then((r) => r?.reason),
  },
  {
    name: "mainline-jetting-requests",
    route: mainlineJettingReqRoute,
    patchKey: "mainlineJettingRequest.reason",
    current: "grease",
    next: "heavy grease",
    make: async () => {
      const { submissionId, projectId } = await base();
      const entryId = await createMainlineJettingRequest(prisma, {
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
          reason: "grease",
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.mainlineJettingRequest
        .findUnique({ where: { id }, select: { reason: true } })
        .then((r) => r?.reason),
  },
  {
    name: "lateral-cleanout-requests",
    route: lateralCleanoutReqRoute,
    patchKey: "lateralCleanoutRequest.reason",
    current: "no access point",
    next: "no surface access point",
    make: async () => {
      const { submissionId, projectId } = await base();
      const propertyId = await resolveProperty(prisma, projectId, addr("123"));
      const entryId = await createLateralCleanoutRequest(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          propertyId,
          lateralId: "L1",
          lateralDepth: 48,
          surfaceType: SurfaceType.concrete,
          reason: "no access point",
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.lateralCleanoutRequest
        .findUnique({ where: { id }, select: { reason: true } })
        .then((r) => r?.reason),
  },
  {
    name: "branch-cleanout-requests",
    route: branchCleanoutReqRoute,
    patchKey: "branchCleanoutRequest.reason",
    current: "no access point",
    next: "no surface access point",
    make: async () => {
      const { submissionId, projectId } = await base();
      const propertyId = await resolveProperty(prisma, projectId, addr("123"));
      const entryId = await createBranchCleanoutRequest(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          propertyId,
          lateralId: "L1",
          branchId: "B1",
          lateralDepth: 48,
          surfaceType: SurfaceType.concrete,
          reason: "no access point",
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.branchCleanoutRequest
        .findUnique({ where: { id }, select: { reason: true } })
        .then((r) => r?.reason),
  },
  {
    // Guards the flags relocated to the request tier: create accepts
    // dewatering + plugRequired, PATCH round-trips plugRequired, and the
    // relocated conflict snapshot covers the new field (the 409 case).
    name: "lateral-jetting-requests (relocated flags)",
    route: lateralJettingReqRoute,
    patchKey: "lateralJettingRequest.plugRequired",
    current: false,
    next: true,
    make: async () => {
      const { submissionId, projectId } = await base();
      const propertyId = await resolveProperty(prisma, projectId, addr("250"));
      const entryId = await createLateralJettingRequest(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: {
          propertyId,
          lateralId: "L1",
          pipeSystem: PipeSystem.sewer,
          fromType: AccessPointType.M,
          fromId: "",
          toType: AccessPointType.F,
          toId: "",
          reason: "roots",
          dewatering: true,
          plugRequired: false,
        },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.lateralJettingRequest
        .findUnique({ where: { id }, select: { plugRequired: true } })
        .then((r) => r?.plugRequired),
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
