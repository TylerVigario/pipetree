/**
 * DELETE /api/submissions/[id]/drafts/[draftId] — discard returns 204 No
 * Content (api-conventions.md § status codes). Covers both success returns
 * (fresh soft-delete + idempotent re-discard) plus the auth gate. The 410
 * finalized-tombstone path is unchanged and not exercised here.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { EntryType } from "@/lib/enum-metadata";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { DELETE } from "@/app/api/submissions/[id]/drafts/[draftId]/route";

async function makeDraft(): Promise<{ submissionId: number; draftId: number }> {
  const world = await buildBaselineWorld(prisma);
  const sub = await makeSubmission(prisma, world);
  const draft = await prisma.draftEntry.create({
    data: { submissionId: sub.id, entryType: EntryType.note, sortOrder: 0, data: {} },
  });
  return { submissionId: sub.id, draftId: draft.id };
}

function del(s: number, d: number, cookie?: string): Promise<Response> {
  const headers: Record<string, string> = { "x-request-id": "req_test0000000000000000000000" };
  if (cookie) headers.cookie = cookie;
  const req = new NextRequest(`http://localhost/api/submissions/${s}/drafts/${d}`, {
    method: "DELETE",
    headers,
  });
  return DELETE(req, { params: Promise.resolve({ id: String(s), draftId: String(d) }) });
}

describe("DELETE drafts/[draftId] — 204 discard", () => {
  it("rejects an unauthenticated request with 401", async () => {
    const { submissionId, draftId } = await makeDraft();
    expect((await del(submissionId, draftId)).status).toBe(401);
  });

  it("soft-deletes with 204 (no body) and sets removedAt", async () => {
    const { submissionId, draftId } = await makeDraft();
    const { cookie } = await loginAs("manager");
    const res = await del(submissionId, draftId, cookie);
    expect(res.status).toBe(204);
    const row = await prisma.draftEntry.findUnique({
      where: { id: draftId },
      select: { removedAt: true },
    });
    expect(row?.removedAt).not.toBeNull();
  });

  it("is idempotent: re-discarding an already-removed draft is also 204", async () => {
    const { submissionId, draftId } = await makeDraft();
    const { cookie } = await loginAs("manager");
    expect((await del(submissionId, draftId, cookie)).status).toBe(204);
    expect((await del(submissionId, draftId, cookie)).status).toBe(204);
  });
});
