/**
 * Entry PM-action response contracts. The qc + verify routes echoed a
 * narrow `select` off the inspection child; they now run through respond():
 *   - PATCH /api/entries/[id]/qc      → qcResponseSchema { qcStatus, qcNotes }
 *   - PATCH /api/entries/[id]/verify  → verifyResponseSchema (VERIFY_SELECT)
 * Both are proven (SameShape) against Pick<MainlineInspection, …>. accept
 * route returns 204 (no body) — see accept.test.ts.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission, makeMainlineRun } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { QcStatus } from "@/lib/enum-metadata";
import { PATCH as qcPatch } from "@/app/api/entries/[entryId]/qc/route";
import { PATCH as verifyPatch } from "@/app/api/entries/[entryId]/verify/route";

function patch(url: string, body: unknown, cookie: string): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: "PATCH",
    headers: {
      "x-request-id": "req_test0000000000000000000000",
      "content-type": "application/json",
      cookie,
    },
    body: JSON.stringify(body),
  });
}

function seg(entryId: number) {
  return { params: Promise.resolve({ entryId: String(entryId) }) };
}

describe("entry PM-action response contracts", () => {
  it("qc returns the narrow { qcStatus, qcNotes } — not the full inspection", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const run = await makeMainlineRun(prisma, sub, { distance: 100 });
    const { cookie } = await loginAs("manager");

    const res = await qcPatch(
      patch(
        `/api/entries/${run.id}/qc`,
        { qcStatus: QcStatus.accepted, qcNotes: "looks good" },
        cookie,
      ),
      seg(run.id),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.qcStatus).toBe(QcStatus.accepted);
    expect(body.qcNotes).toBe("looks good");
    // Narrow QC shape — the inspection's own columns are not echoed.
    expect(body.distance).toBeUndefined();
    expect(body.resultCode).toBeUndefined();
  });

  it("verify returns the VERIFY_SELECT shape", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const run = await makeMainlineRun(prisma, sub, { distance: 100 });
    const { cookie, userId } = await loginAs("manager");

    const res = await verifyPatch(
      patch(`/api/entries/${run.id}/verify`, { step: "videoReceived", completed: true }, cookie),
      seg(run.id),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.id).toBe(run.id);
    expect(body.videoReceivedBy).toBe(userId);
    expect(body.videoReceivedAt).toBeTruthy();
    expect(body.mapUpdatedBy).toBeNull();
    // Narrow verify shape — no inspection columns.
    expect(body.distance).toBeUndefined();
  });
});
