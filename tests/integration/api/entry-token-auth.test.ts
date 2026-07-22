/**
 * Service-token policy on the entry-route factory. Per
 * entry-api-surface.md § "Service tokens", only the three inspection
 * endpoints accept service tokens; every action entry is session-only. The
 * factory encodes this with `allowServiceToken` (default false → session-only).
 *
 * The identity policy runs BEFORE the resource load, so the flag is
 * observable on a non-existent entry: an action route short-circuits the
 * token at the identity gate (403 forbidden) while an inspection route lets
 * it through to the not-found check (404). `canAccessSubmission` is a second,
 * stricter gate that service tokens also fail (null userId, not PM+) — so a
 * real entry would 403 either way; the ghost-entry probe is what isolates the
 * policy itself.
 */

import { describe, expect, it } from "vitest";
import { randomBytes } from "crypto";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { hashPassword } from "@/lib/auth/password";
import { DELETE as notesDelete } from "@/app/api/submissions/[id]/notes/[entryId]/route";
import { DELETE as mainlineDelete } from "@/app/api/submissions/[id]/mainline-inspections/[entryId]/route";

/** Mint a real service token (the keyHash/keyPrefix shape api-auth expects). */
async function mintToken(): Promise<string> {
  const raw = "vst_" + randomBytes(32).toString("hex");
  await prisma.serviceToken.create({
    data: {
      name: "test-token",
      keyHash: await hashPassword(raw),
      keyPrefix: raw.slice(0, 12),
      active: true,
    },
  });
  return raw;
}

type DeleteHandler = (
  req: NextRequest,
  seg: { params: Promise<{ id: string; entryId: string }> },
) => Promise<Response>;

function del(handler: DeleteHandler, sub: number, entry: number, token: string): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/submissions/${sub}/x/${entry}`, {
    method: "DELETE",
    headers: {
      "x-request-id": "req_test0000000000000000000000",
      authorization: `Bearer ${token}`,
    },
  });
  return handler(req, { params: Promise.resolve({ id: String(sub), entryId: String(entry) }) });
}

const GHOST = 999_999_999; // no such entry

describe("entry-route factory — service-token policy", () => {
  it("action DELETE is session-only: a token short-circuits at the identity gate (403)", async () => {
    const token = await mintToken();
    expect((await del(notesDelete, 1, GHOST, token)).status).toBe(403);
  });

  it("inspection DELETE accepts tokens past identity: a token reaches the not-found check (404)", async () => {
    const token = await mintToken();
    expect((await del(mainlineDelete, 1, GHOST, token)).status).toBe(404);
  });
});
