/**
 * GET + PATCH /api/submissions/[id] — the work-day round-trip. The field is
 * `workDate` end-to-end (wire == column == form), so GET echoes `workDate`
 * and a `workDate` patch writes the column directly — no adapter. Typecheck
 * can't see the GET shape (raw-row echo) or the dynamic `updateData[field]`
 * key, so this guards both: the gap that let the rename ship two latent
 * runtime bugs.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { GET, PATCH } from "@/app/api/submissions/[id]/route";

function seg(id: number) {
  return { params: Promise.resolve({ id: String(id) }) };
}

function get(id: number, cookie: string): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/submissions/${id}`, {
    headers: { "x-request-id": "req_test0000000000000000000000", cookie },
  });
  return GET(req, seg(id));
}

function patch(id: number, body: unknown, cookie: string): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/submissions/${id}`, {
    method: "PATCH",
    headers: {
      "x-request-id": "req_test0000000000000000000000",
      "content-type": "application/json",
      cookie,
    },
    body: JSON.stringify(body),
  });
  return PATCH(req, seg(id));
}

describe("submission detail — work-day round-trip (workDate)", () => {
  it("GET exposes the work-day as `workDate`", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const { cookie } = await loginAs("manager");

    const res = await get(sub.id, cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.workDate).toBeTruthy();
    expect(body.date).toBeUndefined();
  });

  it("PATCH of `workDate` updates the column (no unknown-arg failure)", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const { cookie } = await loginAs("manager");

    const before = await prisma.submission.findUnique({
      where: { id: sub.id },
      select: { workDate: true },
    });
    const from = before!.workDate.toISOString().slice(0, 10);
    const to = from === "2026-07-15" ? "2026-07-16" : "2026-07-15";

    const res = await patch(sub.id, { patches: { workDate: { from, to } } }, cookie);
    expect(res.status).toBe(200);

    const after = await prisma.submission.findUnique({
      where: { id: sub.id },
      select: { workDate: true },
    });
    // The work-day actually moved — proves the patch hit the workDate column,
    // not a no-op or a 500 from an unknown Prisma arg.
    expect(after!.workDate.getTime()).not.toBe(before!.workDate.getTime());
  });
});
