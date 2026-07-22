/**
 * attachments response contracts (non-entry clusters — last one).
 * Three JSON shapes run through respond():
 *   - GET /api/attachments → attachmentListResponseSchema (reuses the proven
 *     attachmentReadSchema; the complete-upload 201 reuses it too).
 *   - POST /api/attachments/init → uploadInitResponseSchema.
 *   - GET /api/attachments/sessions/[uploadId] → uploadSessionStatusSchema.
 * The two upload-session schemas are hand-built (no Prisma payload to assert
 * against), so this runtime check is their verification: each route's real
 * output must parse. (Binary GET[id], chunk PUT/204, and {success} DELETE acks
 * stay outside the contract layer.)
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { AttachmentCategory, FileType } from "@/lib/enum-metadata";
import { DEFAULT_CHUNK_SIZE } from "@/lib/uploads/session";
import { GET as attachmentsList } from "@/app/api/attachments/route";
import { POST as uploadInit } from "@/app/api/attachments/init/route";
import { GET as sessionStatus } from "@/app/api/attachments/sessions/[uploadId]/route";

function req(url: string, cookie: string, init?: { method?: string; body?: unknown }): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: init?.method ?? "GET",
    headers: {
      "x-request-id": "req_test0000000000000000000000",
      "content-type": "application/json",
      cookie,
    },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

describe("attachments response contract", () => {
  it("list, init, and session-status return their contracted shapes", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const { cookie } = await loginAs("manager");

    // ── list ──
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
    const list = await attachmentsList(req(`/api/attachments?submissionId=${sub.id}`, cookie), {
      params: Promise.resolve({}),
    });
    expect(list.status).toBe(200);
    const rows = (await list.json()) as Array<Record<string, unknown>>;
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows[0].fileName).toBeTruthy();
    expect("imageMetadata" in rows[0]).toBe(true); // attachmentReadSchema shape

    // ── init ──
    const inited = await uploadInit(
      req("/api/attachments/init", cookie, {
        method: "POST",
        body: {
          scope: "submission",
          submissionId: sub.id,
          scopeId: null,
          category: AttachmentCategory.map,
          caption: null,
          fileName: "map.pdf",
          fileSize: 1,
          fileType: "application/pdf",
          totalChunks: 1,
          chunkSize: DEFAULT_CHUNK_SIZE,
          imageMetadata: null,
        },
      }),
      { params: Promise.resolve({}) },
    );
    expect(inited.status).toBe(201);
    const initBody = (await inited.json()) as {
      uploadId?: unknown;
      chunkSize?: unknown;
      expiresAt?: unknown;
    };
    expect(typeof initBody.uploadId).toBe("string");
    expect(typeof initBody.chunkSize).toBe("number");
    expect(typeof initBody.expiresAt).toBe("string");

    // ── session status ──
    const status = await sessionStatus(
      req(`/api/attachments/sessions/${initBody.uploadId as string}`, cookie),
      { params: Promise.resolve({ uploadId: initBody.uploadId as string }) },
    );
    expect(status.status).toBe(200);
    const s = (await status.json()) as {
      uploadId?: unknown;
      receivedChunks?: unknown;
      totalChunks?: unknown;
    };
    expect(s.uploadId).toBe(initBody.uploadId);
    expect(Array.isArray(s.receivedChunks)).toBe(true);
    expect(s.totalChunks).toBe(1);
  });
});
