/**
 * GET /api/submissions/[id] — the detail response contract. The
 * route stops echoing the raw `{ ...log, entries }` Prisma payload and runs it
 * through `submissionDetailResponseSchema` (header + drafts + attachments +
 * the typed-entry union). This GETs a submission seeded with a tap-bearing
 * inspection, an active draft, and a submission-scope attachment and asserts a
 * 200 — i.e. `respond()` accepts the real payload (a schema that rejected real
 * data would 500). The compile-time mutual-assignability proofs (read-schemas
 * + submission.ts) cover the inverse — a dropped column zod would silently
 * strip rather than reject.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission, makeMainlineRun, addr } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { EntryType, AttachmentCategory, FileType } from "@/lib/enum-metadata";
import { GET } from "@/app/api/submissions/[id]/route";

interface DetailBody {
  workDate?: unknown;
  entries: Array<{ kind: string; entry: { mainlineTaps?: unknown[] } }>;
  drafts: Array<{ data?: unknown }>;
  attachments: unknown[];
}

function get(id: number, cookie: string): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/submissions/${id}`, {
    headers: { "x-request-id": "req_test0000000000000000000000", cookie },
  });
  return GET(req, { params: Promise.resolve({ id: String(id) }) });
}

describe("submission detail response contract", () => {
  it("GET returns header + drafts + attachments + the typed-entry union", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);

    // A tap-bearing inspection exercises the richest read schema
    // (entry.mainlineTaps[].property) through the discriminated union.
    await makeMainlineRun(prisma, sub, {
      distance: 100,
      taps: [{ address: addr("100"), building: null, lateralId: "L1", location: 50 }],
    });
    // An active draft (opaque jsonb `data`) + a submission-scope attachment.
    await prisma.draftEntry.create({
      data: {
        submissionId: sub.id,
        entryType: EntryType.note,
        sortOrder: 10,
        data: { text: "wip" },
      },
    });
    await prisma.attachment.create({
      data: {
        submissionId: sub.id,
        category: AttachmentCategory.map,
        filePath: `sub-${sub.id}/map.jpg`,
        fileName: "map.jpg",
        fileSize: 1024,
        fileType: FileType.image,
      },
    });

    const { cookie } = await loginAs("manager");
    const res = await get(sub.id, cookie);
    expect(res.status).toBe(200);

    const body = (await res.json()) as DetailBody;
    expect(body.workDate).toBeTruthy();

    // The entry union dispatched, and the tap-bearing `entry` serialized.
    const inspection = body.entries.find((e) => e.kind === "mainlineInspection");
    expect(inspection).toBeTruthy();
    expect(inspection?.entry.mainlineTaps?.length).toBeGreaterThanOrEqual(1);

    // Drafts (opaque data passed through) + submission-scope attachment.
    expect(body.drafts.length).toBeGreaterThanOrEqual(1);
    expect(body.drafts[0].data).toBeTruthy();
    expect(body.attachments.length).toBeGreaterThanOrEqual(1);
  });
});
