/**
 * PATCH + DELETE /api/submissions/[id]/mainline-inspections/[entryId] — the
 * first entry detail routes on `makeEntryDetailRoutes`. Exercises the
 * factory through the real handlers: identity, submission-access, the
 * field-level conflict path (409 on a stale `from`), the update+audit, and
 * the hard-delete → 204 + pre-delete audit snapshot.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { EventAction, ResultCode } from "@/lib/enum-metadata";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission, makeMainlineRun } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { PATCH, DELETE } from "@/app/api/submissions/[id]/mainline-inspections/[entryId]/route";

async function makeEntry(): Promise<{ submissionId: number; entryId: number }> {
  const world = await buildBaselineWorld(prisma);
  const sub = await makeSubmission(prisma, world);
  const run = await makeMainlineRun(prisma, sub, { resultCode: ResultCode.success, distance: 100 });
  return { submissionId: sub.id, entryId: run.id };
}

function detailRequest(
  method: "PATCH" | "DELETE",
  submissionId: number,
  entryId: number,
  body: unknown,
  cookie?: string,
): Promise<Response> {
  const headers: Record<string, string> = {
    "x-request-id": "req_test0000000000000000000000",
    "content-type": "application/json",
  };
  if (cookie) headers.cookie = cookie;
  const req = new NextRequest(
    `http://localhost/api/submissions/${submissionId}/mainline-inspections/${entryId}`,
    { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) },
  );
  const segment = {
    params: Promise.resolve({ id: String(submissionId), entryId: String(entryId) }),
  };
  return method === "DELETE" ? DELETE(req, segment) : PATCH(req, segment);
}

const patch = (s: number, e: number, body: unknown, c?: string) =>
  detailRequest("PATCH", s, e, body, c);
const del = (s: number, e: number, c?: string) => detailRequest("DELETE", s, e, undefined, c);

describe("PATCH mainline-inspections/[entryId] (makeEntryDetailRoutes)", () => {
  it("rejects unauthenticated with 401", async () => {
    const { submissionId, entryId } = await makeEntry();
    expect((await patch(submissionId, entryId, { patches: {} })).status).toBe(401);
  });

  it("rejects a session without submission access with 403", async () => {
    const { submissionId, entryId } = await makeEntry();
    const { cookie } = await loginAs("operator"); // a different operator — no access
    expect((await patch(submissionId, entryId, { patches: {} }, cookie)).status).toBe(403);
  });

  it("returns 404 for a non-existent entry", async () => {
    const { submissionId } = await makeEntry();
    const { cookie } = await loginAs("manager");
    expect((await patch(submissionId, 999_999_999, { patches: {} }, cookie)).status).toBe(404);
  });

  it("applies a field patch (matching from) and audits an update", async () => {
    const { submissionId, entryId } = await makeEntry();
    const { cookie } = await loginAs("manager");

    const res = await patch(
      submissionId,
      entryId,
      { patches: { "mainlineInspection.distance": { from: 100, to: 142 } } },
      cookie,
    );
    expect(res.status).toBe(200);

    const row = await prisma.mainlineInspection.findUnique({
      where: { id: entryId },
      select: { distance: true },
    });
    expect(row?.distance).toBe(142);

    const event = await prisma.event.findFirst({
      where: { action: EventAction.submission_entry_updated, targetId: entryId },
    });
    expect(event).not.toBeNull();
  });

  it("409s on a stale field baseline (from mismatch) and leaves the row unchanged", async () => {
    const { submissionId, entryId } = await makeEntry();
    const { cookie } = await loginAs("manager");

    const res = await patch(
      submissionId,
      entryId,
      { patches: { "mainlineInspection.distance": { from: 999, to: 142 } } },
      cookie,
    );
    expect(res.status).toBe(409);

    const row = await prisma.mainlineInspection.findUnique({
      where: { id: entryId },
      select: { distance: true },
    });
    expect(row?.distance).toBe(100);
  });
});

describe("DELETE mainline-inspections/[entryId] (makeEntryDetailRoutes)", () => {
  it("rejects unauthenticated with 401", async () => {
    const { submissionId, entryId } = await makeEntry();
    expect((await del(submissionId, entryId)).status).toBe(401);
  });

  it("rejects a session without access with 403", async () => {
    const { submissionId, entryId } = await makeEntry();
    const { cookie } = await loginAs("operator");
    expect((await del(submissionId, entryId, cookie)).status).toBe(403);
  });

  it("hard-deletes the row and audits with the pre-delete snapshot", async () => {
    const { submissionId, entryId } = await makeEntry();
    const { cookie } = await loginAs("manager");

    const res = await del(submissionId, entryId, cookie);
    expect(res.status).toBe(204);

    expect(await prisma.submissionEntry.findUnique({ where: { id: entryId } })).toBeNull();
    const event = await prisma.event.findFirst({
      where: { action: EventAction.submission_entry_deleted, targetId: entryId },
    });
    expect(event).not.toBeNull();
  });
});
