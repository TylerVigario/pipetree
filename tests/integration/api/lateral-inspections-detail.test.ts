/**
 * PATCH + DELETE /api/submissions/[id]/lateral-inspections/[entryId] — the
 * first detail routes on the branches-capable `makeEntryDetailRoutes`.
 * Validates the lateral migration + the factory's branches extension: the
 * lateral snapshot (which includes the `branches` bucket) drives conflict
 * detection, and the field update / hard-delete / audit flow works.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { AccessPointType, EventAction } from "@/lib/enum-metadata";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission, makeLateralRun, addr } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { PATCH, DELETE } from "@/app/api/submissions/[id]/lateral-inspections/[entryId]/route";

async function makeEntry(): Promise<{ submissionId: number; entryId: number }> {
  const world = await buildBaselineWorld(prisma);
  const sub = await makeSubmission(prisma, world);
  const run = await makeLateralRun(prisma, sub, {
    address: addr("123"),
    building: null,
    distance: 30,
    from: { type: AccessPointType.M, id: "" },
    to: { type: AccessPointType.F, id: "" },
  });
  return { submissionId: sub.id, entryId: run.id };
}

function detail(
  method: "PATCH" | "DELETE",
  s: number,
  e: number,
  body: unknown,
  cookie?: string,
): Promise<Response> {
  const headers: Record<string, string> = {
    "x-request-id": "req_test0000000000000000000000",
    "content-type": "application/json",
  };
  if (cookie) headers.cookie = cookie;
  const req = new NextRequest(`http://localhost/api/submissions/${s}/lateral-inspections/${e}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const seg = { params: Promise.resolve({ id: String(s), entryId: String(e) }) };
  return method === "DELETE" ? DELETE(req, seg) : PATCH(req, seg);
}

describe("lateral-inspections detail (branches-capable makeEntryDetailRoutes)", () => {
  it("rejects unauthenticated PATCH with 401", async () => {
    const { submissionId, entryId } = await makeEntry();
    expect((await detail("PATCH", submissionId, entryId, { patches: {} })).status).toBe(401);
  });

  it("rejects a session without access with 403", async () => {
    const { submissionId, entryId } = await makeEntry();
    const { cookie } = await loginAs("operator");
    expect((await detail("PATCH", submissionId, entryId, { patches: {} }, cookie)).status).toBe(
      403,
    );
  });

  it("applies a field patch (matching from) and audits an update", async () => {
    const { submissionId, entryId } = await makeEntry();
    const { cookie } = await loginAs("manager");
    const res = await detail(
      "PATCH",
      submissionId,
      entryId,
      { patches: { "lateralInspection.distance": { from: 30, to: 42 } } },
      cookie,
    );
    expect(res.status).toBe(200);
    const row = await prisma.lateralInspection.findUnique({
      where: { id: entryId },
      select: { distance: true },
    });
    expect(row?.distance).toBe(42);
    const ev = await prisma.event.findFirst({
      where: { action: EventAction.submission_entry_updated, targetId: entryId },
    });
    expect(ev).not.toBeNull();
  });

  it("patches permissionRequired false → true (access field lives in the snapshot)", async () => {
    const { submissionId, entryId } = await makeEntry();
    const { cookie } = await loginAs("manager");
    const res = await detail(
      "PATCH",
      submissionId,
      entryId,
      { patches: { "lateralInspection.permissionRequired": { from: false, to: true } } },
      cookie,
    );
    expect(res.status).toBe(200);
    const row = await prisma.lateralInspection.findUnique({
      where: { id: entryId },
      select: { permissionRequired: true },
    });
    expect(row?.permissionRequired).toBe(true);
  });

  it("accepts RV (roof vent) as an access-point endpoint — the roof signal", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const run = await makeLateralRun(prisma, sub, {
      address: addr("123"),
      building: null,
      distance: 30,
      from: { type: AccessPointType.RV, id: "" },
      to: { type: AccessPointType.F, id: "" },
    });
    const row = await prisma.lateralInspection.findUnique({
      where: { id: run.id },
      select: { fromType: true },
    });
    expect(row?.fromType).toBe(AccessPointType.RV);
  });

  it("409s on a stale baseline (the lateral snapshot drives conflict detection)", async () => {
    const { submissionId, entryId } = await makeEntry();
    const { cookie } = await loginAs("manager");
    const res = await detail(
      "PATCH",
      submissionId,
      entryId,
      { patches: { "lateralInspection.distance": { from: 999, to: 42 } } },
      cookie,
    );
    expect(res.status).toBe(409);
  });

  it("hard-deletes the row and audits", async () => {
    const { submissionId, entryId } = await makeEntry();
    const { cookie } = await loginAs("manager");
    expect((await detail("DELETE", submissionId, entryId, undefined, cookie)).status).toBe(204);
    expect(await prisma.submissionEntry.findUnique({ where: { id: entryId } })).toBeNull();
    const ev = await prisma.event.findFirst({
      where: { action: EventAction.submission_entry_deleted, targetId: entryId },
    });
    expect(ev).not.toBeNull();
  });
});
