/**
 * Layer 2 — API handler, the real thing.
 *
 * We import the actual exported `PATCH` from the accept route and call it
 * with a `NextRequest` carrying a real signed session cookie (`loginAs`).
 * That exercises the whole handler against real Postgres: getApiContext's
 * auth + device-binding, the PM+ gate, id parsing, the not-found /
 * not-inspection / already-accepted guards, the transactional write, the
 * audit event, and the response status. No mocks — not the DB, not auth.
 *
 * These tests deliberately do NOT use the rollback-tx rig (tests/helpers/
 * db.ts). The handler writes through the `prisma` singleton, outside any
 * test-owned transaction, so a wrapping tx would never see — or roll back
 * — its mutations. Instead each test self-scopes: it builds its own
 * submission + entry via the singleton and asserts only on those rows.
 * pipetree_test is dropped + recreated per `vitest` run, so committed rows
 * never leak across runs, and unique-keyed factory data never collides
 * across tests within a run.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { EventAction, EventActorSource, QcStatus, ResultCode } from "@/lib/enum-metadata";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission, makeMainlineRun } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { PATCH } from "@/app/api/entries/[entryId]/accept/route";

// buildBaselineWorld + factories are typed against PrismaTx; the singleton
// satisfies that surface, so committing through it is just passing `prisma`.
async function questionableMainline(): Promise<{ entryId: number; submissionId: number }> {
  const world = await buildBaselineWorld(prisma);
  const sub = await makeSubmission(prisma, world);
  const run = await makeMainlineRun(prisma, sub, {
    resultCode: ResultCode.questionable,
    distance: 100,
  });
  return { entryId: run.id, submissionId: sub.id };
}

function patch(entryId: number, cookie?: string): Promise<Response> {
  // x-request-id stands in for the proxy stamp the real audit path reads;
  // x-forwarded-for / user-agent exercise the IP + UA capture.
  const headers: Record<string, string> = {
    "x-request-id": "req_test0000000000000000000000",
    "x-forwarded-for": "203.0.113.7",
    "user-agent": "pipetree-test",
  };
  if (cookie) headers.cookie = cookie;
  const req = new NextRequest(`http://localhost/api/entries/${entryId}/accept`, {
    method: "PATCH",
    headers,
  });
  return PATCH(req, { params: Promise.resolve({ entryId: String(entryId) }) });
}

describe("PATCH /api/entries/[entryId]/accept", () => {
  it("rejects an unauthenticated request with 401", async () => {
    const { entryId } = await questionableMainline();
    const res = await patch(entryId);
    expect(res.status).toBe(401);

    const row = await prisma.mainlineInspection.findUnique({
      where: { id: entryId },
      select: { qcStatus: true },
    });
    expect(row?.qcStatus).not.toBe(QcStatus.accepted);
  });

  it("rejects a non-PM session (operator) with 403 and leaves the entry untouched", async () => {
    const { entryId } = await questionableMainline();
    const { cookie } = await loginAs("operator");
    const res = await patch(entryId, cookie);
    expect(res.status).toBe(403);

    const row = await prisma.mainlineInspection.findUnique({
      where: { id: entryId },
      select: { qcStatus: true },
    });
    expect(row?.qcStatus).not.toBe(QcStatus.accepted);
  });

  it("accepts for a PM session: flips qcStatus, preserves the operator resultCode, audits the actor", async () => {
    const { entryId } = await questionableMainline();
    const { cookie, userId } = await loginAs("manager");

    const res = await patch(entryId, cookie);
    expect(res.status).toBe(204);

    const row = await prisma.mainlineInspection.findUnique({
      where: { id: entryId },
      select: { qcStatus: true, resultCode: true },
    });
    expect(row?.qcStatus).toBe(QcStatus.accepted);
    // PM determination layer only — the operator's original code is preserved.
    expect(row?.resultCode).toBe(ResultCode.questionable);

    const event = await prisma.event.findFirst({
      where: { action: EventAction.submission_entry_accepted, targetId: entryId },
    });
    expect(event).not.toBeNull();
    expect(event?.actorSource).toBe(EventActorSource.session);
    expect(event?.actorUserId).toBe(userId);
  });

  it("rejects a second accept with 400 (already accepted)", async () => {
    const { entryId } = await questionableMainline();
    const { cookie } = await loginAs("manager");

    expect((await patch(entryId, cookie)).status).toBe(204);
    expect((await patch(entryId, cookie)).status).toBe(400);
  });

  it("returns 404 for a non-existent entry", async () => {
    const { cookie } = await loginAs("manager");
    const res = await patch(999_999_999, cookie);
    expect(res.status).toBe(404);
  });
});
