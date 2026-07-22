/**
 * mainline-taps response contract (non-entry clusters). PATCH
 * /api/mainline-taps/[id] sets the obligation level and returns the bare
 * MainlineTap row (no relations) through respond(mainlineTapResponseSchema).
 * This seeds a tap-bearing inspection, flips the obligation, and asserts the
 * bare shape (obligation updated, no nested `property`). Compile-time
 * SameShape (tap.ts) covers the column set vs the MainlineTap model.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

// Spy the broadcast; keep every other export real (the SSE module has
// import-time setup the route's graph relies on). Declared before the imports
// it affects, per the repo's mock-first convention (see
// tests/unit/audit-request-context.test.ts).
vi.mock("@/lib/realtime/notify", async (orig) => ({
  ...(await orig<typeof import("@/lib/realtime/notify")>()),
  notifySubmissionChange: vi.fn(),
}));

import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission, makeMainlineRun, addr } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { TapObligationLevel } from "@/lib/enum-metadata";
import { notifySubmissionChange } from "@/lib/realtime/notify";
import { PATCH } from "@/app/api/mainline-taps/[id]/route";

function seg(id: number) {
  return { params: Promise.resolve({ id: String(id) }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("mainline-taps response contract", () => {
  it("PATCH returns the bare tap row with the updated obligation (no property)", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const run = await makeMainlineRun(prisma, sub, {
      distance: 100,
      taps: [
        {
          address: addr("100"),
          building: null,
          lateralId: "L1",
          location: 50,
          obligationLevel: TapObligationLevel.full,
        },
      ],
    });
    const tap = await prisma.mainlineTap.findFirstOrThrow({ where: { entryId: run.id } });
    const { cookie } = await loginAs("manager");

    const req = new NextRequest(`http://localhost/api/mainline-taps/${tap.id}`, {
      method: "PATCH",
      headers: {
        "x-request-id": "req_test0000000000000000000000",
        "content-type": "application/json",
        cookie,
      },
      body: JSON.stringify({ obligationLevel: TapObligationLevel.pl }),
    });
    const res = await PATCH(req, seg(tap.id));
    expect(res.status).toBe(200);

    const body = (await res.json()) as Record<string, unknown>;
    expect(body.id).toBe(tap.id);
    expect(body.obligationLevel).toBe(TapObligationLevel.pl);
    expect(typeof body.entryId).toBe("number");
    expect(body.location).toBe(50);
    // Bare row — the property relation is NOT serialized here.
    expect(body.property).toBeUndefined();
  });

  it("PATCH propagates the change: bumps parent entry.updatedAt + broadcasts", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const run = await makeMainlineRun(prisma, sub, {
      distance: 100,
      taps: [
        {
          address: addr("100"),
          building: null,
          lateralId: "L1",
          location: 50,
          obligationLevel: TapObligationLevel.full,
        },
      ],
    });
    const tap = await prisma.mainlineTap.findFirstOrThrow({ where: { entryId: run.id } });
    const { cookie } = await loginAs("manager");

    // Capture the parent entry's updatedAt right before the PATCH.
    const before = await prisma.submissionEntry.findUniqueOrThrow({
      where: { id: run.id },
      select: { updatedAt: true },
    });

    const req = new NextRequest(`http://localhost/api/mainline-taps/${tap.id}`, {
      method: "PATCH",
      headers: {
        "x-request-id": "req_test0000000000000000000000",
        "content-type": "application/json",
        cookie,
      },
      body: JSON.stringify({ obligationLevel: TapObligationLevel.pl }),
    });
    const res = await PATCH(req, seg(tap.id));
    expect(res.status).toBe(200);

    // Delta endpoint is keyed on entry.updatedAt > since — the obligation flip
    // must advance it, or other tabs/devices never see the change.
    const after = await prisma.submissionEntry.findUniqueOrThrow({
      where: { id: run.id },
      select: { updatedAt: true },
    });
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());

    // And SSE/polling clients are told to refetch.
    expect(notifySubmissionChange).toHaveBeenCalledWith(sub.id);
  });
});
