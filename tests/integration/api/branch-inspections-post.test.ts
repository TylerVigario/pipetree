/**
 * POST /api/submissions/[id]/branch-inspections — route-wiring smoke for the
 * branch collection descriptor.
 *
 * The 201 create path (extractInput → create → read) is typed and covered
 * transitively: branch-inspections-detail creates via `makeBranchRun`
 * (`createBranchInspection` + `branchInspectionReadInclude`), and
 * mainline-inspections-post proves the `makeEntryCollectionRoute`
 * orchestration. This confirms the descriptor yields a wired POST handler
 * (auth + submission-access + schema gate) — catching gross wiring errors a
 * compile can't.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { POST } from "@/app/api/submissions/[id]/branch-inspections/route";

function post(submissionId: number, body: unknown, cookie?: string): Promise<Response> {
  const headers: Record<string, string> = {
    "x-request-id": "req_test0000000000000000000000",
    "content-type": "application/json",
  };
  if (cookie) headers.cookie = cookie;
  const req = new NextRequest(
    `http://localhost/api/submissions/${submissionId}/branch-inspections`,
    { method: "POST", headers, body: JSON.stringify(body) },
  );
  return POST(req, { params: Promise.resolve({ id: String(submissionId) }) });
}

describe("POST branch-inspections (makeEntryCollectionRoute — wiring smoke)", () => {
  it("rejects an unauthenticated request with 401", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    expect((await post(sub.id, { notes: null, branchInspection: {} })).status).toBe(401);
  });

  it("rejects an invalid body with 400 (auth + access + schema gate wired)", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const { cookie } = await loginAs("manager"); // PM ⇒ access, so we reach the schema gate
    const res = await post(sub.id, { notes: null, branchInspection: { bogus: true } }, cookie);
    expect(res.status).toBe(400);
  });
});
