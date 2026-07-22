/**
 * POST /api/submissions/[id]/mainline-inspections — the first entry route on
 * `makeEntryCollectionRoute`. Exercises the factory's orchestration through
 * the real handler: identity (401), submission-access (403), create + audit
 * (201 + entity), and validation (400). Once this passes, the other 19
 * collection routes are ~8-line descriptors over the same path.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import {
  AccessPointType,
  Direction,
  EventAction,
  PipeSystem,
  ResultCode,
} from "@/lib/enum-metadata";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { POST } from "@/app/api/submissions/[id]/mainline-inspections/route";

function validBody() {
  return {
    notes: "clean run",
    mainlineInspection: {
      pipeSystem: PipeSystem.sewer,
      fromType: AccessPointType.MH,
      fromId: "100",
      toType: AccessPointType.MH,
      toId: "101",
      direction: Direction.upstream,
      isContinuation: false,
      distance: 100,
      depthFrom: null,
      depthTo: null,
      visualOnly: false,
      resultCode: ResultCode.success,
      taps: [],
    },
  };
}

function post(submissionId: number, body: unknown, cookie?: string): Promise<Response> {
  const headers: Record<string, string> = {
    "x-request-id": "req_test0000000000000000000000",
    "content-type": "application/json",
  };
  if (cookie) headers.cookie = cookie;
  const req = new NextRequest(
    `http://localhost/api/submissions/${submissionId}/mainline-inspections`,
    { method: "POST", headers, body: JSON.stringify(body) },
  );
  return POST(req, { params: Promise.resolve({ id: String(submissionId) }) });
}

describe("POST /api/submissions/[id]/mainline-inspections (makeEntryCollectionRoute)", () => {
  it("rejects an unauthenticated request with 401", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    expect((await post(sub.id, validBody())).status).toBe(401);
  });

  it("rejects a caller without submission access with 403", async () => {
    const world = await buildBaselineWorld(prisma); // submission owned by the baseline operator
    const sub = await makeSubmission(prisma, world);
    const { cookie } = await loginAs("operator"); // a different operator — no access
    expect((await post(sub.id, validBody(), cookie)).status).toBe(403);
  });

  it("creates the entry for a PM: 201 + the entity, and audits the creation", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const { cookie } = await loginAs("manager"); // PM ⇒ submission access

    const res = await post(sub.id, validBody(), cookie);
    expect(res.status).toBe(201);
    const created = (await res.json()) as { id: number; resultCode: string };
    expect(created.resultCode).toBe(ResultCode.success);

    const entry = await prisma.submissionEntry.findUnique({ where: { id: created.id } });
    expect(entry?.submissionId).toBe(sub.id);

    const event = await prisma.event.findFirst({
      where: { action: EventAction.submission_entry_created, targetId: created.id },
    });
    expect(event).not.toBeNull();
  });

  it("rejects an invalid body with 400", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const { cookie } = await loginAs("manager");
    const res = await post(sub.id, { notes: null, mainlineInspection: { bogus: true } }, cookie);
    expect(res.status).toBe(400);
  });
});
