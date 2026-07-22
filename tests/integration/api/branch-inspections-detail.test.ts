/**
 * PATCH + DELETE /api/submissions/[id]/branch-inspections/[entryId] —
 * branch-inspection on `makeEntryDetailRoutes`. Validates the branch
 * migration + its relocated `branchInspectionSnapshot` (the per-type bit
 * typecheck can't verify): conflict detection, update + audit, hard-delete.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { AccessPointType, EventAction } from "@/lib/enum-metadata";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission, makeBranchRun, addr } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { PATCH, DELETE } from "@/app/api/submissions/[id]/branch-inspections/[entryId]/route";

async function makeEntry(): Promise<{ submissionId: number; entryId: number }> {
  const world = await buildBaselineWorld(prisma);
  const sub = await makeSubmission(prisma, world);
  const run = await makeBranchRun(prisma, sub, {
    address: addr("123"),
    building: null,
    lateralId: "L1",
    branchId: "B1",
    from: { type: AccessPointType.F, id: "" },
    to: { type: AccessPointType.B, id: "1" },
    distance: 30,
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
  const req = new NextRequest(`http://localhost/api/submissions/${s}/branch-inspections/${e}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const seg = { params: Promise.resolve({ id: String(s), entryId: String(e) }) };
  return method === "DELETE" ? DELETE(req, seg) : PATCH(req, seg);
}

describe("branch-inspections detail (makeEntryDetailRoutes)", () => {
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
      { patches: { "branchInspection.distance": { from: 30, to: 42 } } },
      cookie,
    );
    expect(res.status).toBe(200);
    const row = await prisma.branchInspection.findUnique({
      where: { id: entryId },
      select: { distance: true },
    });
    expect(row?.distance).toBe(42);
    const ev = await prisma.event.findFirst({
      where: { action: EventAction.submission_entry_updated, targetId: entryId },
    });
    expect(ev).not.toBeNull();
  });

  it("409s on a stale baseline (the branch snapshot drives conflict detection)", async () => {
    const { submissionId, entryId } = await makeEntry();
    const { cookie } = await loginAs("manager");
    const res = await detail(
      "PATCH",
      submissionId,
      entryId,
      { patches: { "branchInspection.distance": { from: 999, to: 42 } } },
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
