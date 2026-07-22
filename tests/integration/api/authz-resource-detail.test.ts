/**
 * Authz matrix — Layer 4b: resource ownership on child-loading routes.
 *
 * The complement of L4a. L4a swept the submission-keyed routes that run the
 * resource check right after loading the submission by its path id. The routes
 * here load a *child* first (an entry, draft, or attachment) — so a ghost child
 * 404s before the check is reached, and proving the resource gate needs a real
 * child owned by operator A. A non-owner operator (passes the identity gate,
 * isn't owner/collaborator/PM) must still get 403.
 *
 * Bespoke rather than a glob sweep: each path needs a different real fixture,
 * so handlers are imported directly. The ~22 typed entry-detail routes share a
 * single `canAccessSubmission` line in `makeEntryDetailRoutes` — one
 * representative (`notes/[entryId]`) exercises it; every typed entry-detail
 * route is already swept at the identity-gate level by L2/L3 (policyName
 * discovery), and the collection variant's check by L4a.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { AttachmentCategory, EntryType, FileType } from "@/lib/enum-metadata";

import {
  PATCH as notesPatch,
  DELETE as notesDelete,
} from "@/app/api/submissions/[id]/notes/[entryId]/route";
import { GET as attachmentGet, DELETE as attachmentDelete } from "@/app/api/attachments/[id]/route";
import {
  PATCH as draftPatch,
  DELETE as draftDelete,
} from "@/app/api/submissions/[id]/drafts/[draftId]/route";
import { DELETE as collaboratorDelete } from "@/app/api/submissions/[id]/collaborators/[userId]/route";
import { POST as attachmentInit } from "@/app/api/attachments/init/route";

const REQ_ID = "req_test0000000000000000000000";

let subId: number;
let entryId: number;
let attachmentId: number;
let draftId: number;
let ownerId: number;
let caller: { userId: number; cookie: string };

beforeAll(async () => {
  const world = await buildBaselineWorld(prisma); // owner = world.userId
  ownerId = world.userId;
  const sub = await makeSubmission(prisma, world);
  subId = sub.id;

  const entry = await prisma.submissionEntry.create({
    data: {
      submissionId: subId,
      projectId: world.projectId,
      entryType: EntryType.note,
      sortOrder: 0,
    },
  });
  entryId = entry.id;

  const attachment = await prisma.attachment.create({
    data: {
      submissionId: subId,
      category: AttachmentCategory.document,
      filePath: "test/authz-l4b.jpg",
      fileName: "authz-l4b.jpg",
      fileSize: 1,
      fileType: FileType.image,
    },
  });
  attachmentId = attachment.id;

  const draft = await prisma.draftEntry.create({
    data: { submissionId: subId, entryType: EntryType.note, sortOrder: 0, data: {} },
  });
  draftId = draft.id;

  // Different operator: clears the identity gate, but isn't owner/collaborator/PM.
  caller = await loginAs("operator");
});

function request(method: string, body?: unknown): NextRequest {
  return new NextRequest("http://localhost/api/_authz_probe", {
    method,
    headers: { "x-request-id": REQ_ID, "content-type": "application/json", cookie: caller.cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("authz matrix — resource ownership on child-loading routes (L4b)", () => {
  it("fixture sanity: the caller is not the submission owner", () => {
    expect(caller.userId).not.toBe(ownerId);
  });

  it("entry detail (notes/[entryId]) PATCH + DELETE → 403 for a non-owner", async () => {
    const seg = { params: Promise.resolve({ id: String(subId), entryId: String(entryId) }) };
    expect((await notesPatch(request("PATCH", {}), seg)).status).toBe(403);
    expect((await notesDelete(request("DELETE"), seg)).status).toBe(403);
  });

  it("attachments/[id] GET + DELETE → 403 for a non-owner", async () => {
    const seg = { params: Promise.resolve({ id: String(attachmentId) }) };
    expect((await attachmentGet(request("GET"), seg)).status).toBe(403);
    expect((await attachmentDelete(request("DELETE"), seg)).status).toBe(403);
  });

  it("drafts/[draftId] PATCH + DELETE → 403 for a non-owner", async () => {
    const seg = { params: Promise.resolve({ id: String(subId), draftId: String(draftId) }) };
    expect((await draftPatch(request("PATCH", {}), seg)).status).toBe(403);
    expect((await draftDelete(request("DELETE"), seg)).status).toBe(403);
  });

  it("collaborators/[userId] DELETE → 403 (canAccessOwn; ghost target denied before lookup)", async () => {
    const seg = { params: Promise.resolve({ id: String(subId), userId: "999999999" }) };
    expect((await collaboratorDelete(request("DELETE"), seg)).status).toBe(403);
  });

  it("attachments/init POST → 403 (resource gate on the body's submissionId)", async () => {
    const body = {
      scope: "submission",
      submissionId: subId,
      scopeId: null,
      category: AttachmentCategory.document,
      caption: null,
      fileName: "x.jpg",
      fileSize: 1,
      fileType: "image/jpeg",
      totalChunks: 1,
      chunkSize: 1,
      imageMetadata: null,
    };
    const seg = { params: Promise.resolve({}) };
    expect((await attachmentInit(request("POST", body), seg)).status).toBe(403);
  });
});
