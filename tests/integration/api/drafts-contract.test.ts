/**
 * drafts response contracts. POST /api/submissions/[id]/drafts and
 * PATCH .../drafts/[draftId] return the bare DraftEntry row (no relations)
 * through respond(draftScalarResponseSchema) — distinct from the
 * with-attachments draft shape in the submission detail payload. DELETE is
 * 204. This asserts the bare scalar shape (data passes through, no
 * `attachments` key). Compile-time SameShape (draft.ts) vs the DraftEntry
 * model.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { EntryType } from "@/lib/enum-metadata";
import { POST as draftCreate } from "@/app/api/submissions/[id]/drafts/route";
import { PATCH as draftPatch } from "@/app/api/submissions/[id]/drafts/[draftId]/route";

function reqFor(url: string, cookie: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: "POST",
    headers: {
      "x-request-id": "req_test0000000000000000000000",
      "content-type": "application/json",
      cookie,
    },
    body: JSON.stringify(body),
  });
}

describe("drafts response contract", () => {
  it("POST + PATCH return the bare DraftEntry row (data through, no attachments)", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const { cookie } = await loginAs("manager");

    const created = await draftCreate(
      reqFor(`/api/submissions/${sub.id}/drafts`, cookie, {
        entryType: EntryType.note,
        data: { text: "wip" },
      }),
      { params: Promise.resolve({ id: String(sub.id) }) },
    );
    expect(created.status).toBe(201);
    const c = (await created.json()) as Record<string, unknown>;
    expect(typeof c.id).toBe("number");
    expect(c.entryType).toBe(EntryType.note);
    expect(c.data).toMatchObject({ text: "wip" });
    expect(c.removedAt).toBeNull();
    expect("attachments" in c).toBe(false); // bare scalar shape

    const draftId = c.id as number;
    const patched = await draftPatch(
      reqFor(`/api/submissions/${sub.id}/drafts/${draftId}`, cookie, {
        patches: { text: { from: "wip", to: "updated" } },
      }),
      { params: Promise.resolve({ id: String(sub.id), draftId: String(draftId) }) },
    );
    expect(patched.status).toBe(200);
    const p = (await patched.json()) as Record<string, unknown>;
    expect(p.data).toMatchObject({ text: "updated" });
    expect("attachments" in p).toBe(false);
  });
});
