/**
 * GET /api/submissions/[id]/changes — the delta-poll response contract.
 * The route stopped echoing the raw `{ entries, drafts, attachments, now }`
 * object and runs it through submissionChangesResponseSchema, which reuses the
 * same read schemas as the detail GET (loadedEntrySchema, draftEntryReadSchema,
 * attachmentReadSchema) per `{ upserted, deleted }` section. With a far-past
 * `since` everything is upserted, so this exercises all three sections.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission, makeMainlineRun } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { EntryType, AttachmentCategory, FileType } from "@/lib/enum-metadata";
import { GET } from "@/app/api/submissions/[id]/changes/route";

function seg(id: number) {
  return { params: Promise.resolve({ id: String(id) }) };
}

describe("submission changes delta contract", () => {
  it("GET ?since=<far past> upserts entries + drafts + attachments in the envelope", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    await makeMainlineRun(prisma, sub, { distance: 100 });
    await prisma.draftEntry.create({
      data: {
        submissionId: sub.id,
        entryType: EntryType.note,
        sortOrder: 9,
        data: { text: "wip" },
      },
    });
    await prisma.attachment.create({
      data: {
        submissionId: sub.id,
        category: AttachmentCategory.map,
        filePath: `sub-${sub.id}/map.pdf`,
        fileName: "map.pdf",
        fileSize: 1,
        fileType: FileType.pdf,
      },
    });
    const { cookie } = await loginAs("manager");

    const req = new NextRequest(
      `http://localhost/api/submissions/${sub.id}/changes?since=2000-01-01T00:00:00.000Z`,
      { headers: { "x-request-id": "req_test0000000000000000000000", cookie } },
    );
    const res = await GET(req, seg(sub.id));
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      entries: { upserted: Array<{ kind?: string }>; deleted: unknown };
      drafts: { upserted: Array<{ attachments?: unknown }>; deleted: unknown };
      attachments: { upserted: unknown[]; deleted: unknown };
      now?: unknown;
    };
    expect(body.entries.upserted.some((e) => e.kind === "mainlineInspection")).toBe(true);
    expect(Array.isArray(body.entries.deleted)).toBe(true);
    expect(body.drafts.upserted.length).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(body.drafts.upserted[0].attachments)).toBe(true); // draftEntryReadSchema shape
    expect(body.attachments.upserted.length).toBeGreaterThanOrEqual(1);
    expect(typeof body.now).toBe("string");
  });
});
