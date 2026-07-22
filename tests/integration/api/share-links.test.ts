/**
 * Share links — mint / list / revoke + the public share-scoped byte
 * route (docs/platform/share-links.md).
 *
 * Pins the capability contract:
 *   - mint is owner/collaborator/PM+ (session); the raw token appears
 *     once in `path` and never again (hashed at rest, absent from
 *     list responses and audit payloads)
 *   - revoke is idempotent and kills the public surface immediately
 *   - the byte route serves EXACTLY the shared submission's
 *     attachments — cross-submission ids, draft-scoped attachments,
 *     and dead tokens are uniform 404s
 *   - mint/revoke land on the submission's audit timeline
 *
 * Role/source denies (service token → 403 etc.) ride the authz
 * matrices — the public route is PUBLIC_ALLOWLIST'd there instead.
 */

import { describe, expect, it, beforeAll, afterAll } from "vitest";
import { NextRequest } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import prisma from "@/lib/db";
import { STORAGE_PATH } from "@/lib/settings";
import { hashToken } from "@/lib/auth/invite-token";
import { AttachmentCategory, EventAction, FileType, SubmissionStatus } from "@/lib/enum-metadata";
import { buildBaselineWorld } from "../../helpers/world";
import { loginAs, type TestSession } from "../../helpers/auth";
import { POST as mintRoute, GET as listRoute } from "@/app/api/submissions/[id]/share-links/route";
import { DELETE as revokeRoute } from "@/app/api/share-links/[id]/route";
import { GET as shareBytesRoute } from "@/app/api/share/[token]/attachments/[id]/route";

const REQ = "req_sharelinks00000000000000000";

function authed(url: string, method: string, cookie: string): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method,
    headers: { "x-request-id": REQ, cookie },
  });
}

const seg = <P extends Record<string, string>>(params: P) => ({
  params: Promise.resolve(params),
});

let counter = 0;

/** Fresh submission with a unique workDate (unique per
 *  (workDate, userId, projectId)) so tests never collide. */
async function makeSubmission(ownerId: number, projectId: number, truckId: number) {
  counter += 1;
  return prisma.submission.create({
    data: {
      workDate: new Date(Date.UTC(2031, 0, 1 + counter)),
      userId: ownerId,
      truckId,
      projectId,
      status: SubmissionStatus.draft,
    },
  });
}

interface MintBody {
  path: string;
  link: { id: number; submissionId: number; viewCount: number };
}

async function mint(submissionId: number, cookie: string): Promise<MintBody> {
  const res = await mintRoute(
    authed(`/api/submissions/${submissionId}/share-links`, "POST", cookie),
    seg({ id: String(submissionId) }),
  );
  expect(res.status).toBe(201);
  return (await res.json()) as MintBody;
}

let operator: TestSession;
let manager: TestSession;
let world: Awaited<ReturnType<typeof buildBaselineWorld>>;
const blobsToClean: string[] = [];

beforeAll(async () => {
  [operator, manager, world] = await Promise.all([
    loginAs("operator"),
    loginAs("manager"),
    buildBaselineWorld(prisma),
  ]);
});

afterAll(async () => {
  await Promise.allSettled(blobsToClean.map((p) => fs.unlink(p)));
});

describe("share links — mint / list / revoke", () => {
  it("owner mints: 201, raw token once, hash at rest, audited", async () => {
    const sub = await makeSubmission(operator.userId, world.projectId, world.truckId);
    const body = await mint(sub.id, operator.cookie);

    expect(body.path).toMatch(/^\/share\/[0-9a-f]{64}$/);
    const raw = body.path.slice("/share/".length);
    expect(JSON.stringify(body.link)).not.toContain("tokenHash");

    const row = await prisma.shareLink.findUniqueOrThrow({ where: { id: body.link.id } });
    expect(row.tokenHash).toBe(hashToken(raw));
    expect(row.tokenHash).not.toBe(raw);
    // Contract: indefinite by default — no expiry unless explicitly chosen.
    expect(row.expiresAt).toBeNull();

    const event = await prisma.event.findFirst({
      where: { action: EventAction.share_link_created, targetId: sub.id },
      orderBy: { id: "desc" },
    });
    expect(event).not.toBeNull();
    expect(event?.actorUserId).toBe(operator.userId);
    expect(JSON.stringify(event?.payload)).not.toContain(row.tokenHash);
  });

  it("explicit expiry is honored; values over the 365-day cap are rejected", async () => {
    const sub = await makeSubmission(operator.userId, world.projectId, world.truckId);

    // Explicit 30-day expiry.
    const res = await mintRoute(
      new NextRequest(`http://localhost/api/submissions/${sub.id}/share-links`, {
        method: "POST",
        headers: {
          "x-request-id": REQ,
          "content-type": "application/json",
          cookie: operator.cookie,
        },
        body: JSON.stringify({ expiresInDays: 30 }),
      }),
      seg({ id: String(sub.id) }),
    );
    expect(res.status).toBe(201);
    const created = (await res.json()) as MintBody;
    const row = await prisma.shareLink.findUniqueOrThrow({ where: { id: created.link.id } });
    expect(row.expiresAt).not.toBeNull();
    const days = (row.expiresAt!.getTime() - row.createdAt.getTime()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);

    // Over the cap — contract violation, 400.
    const over = await mintRoute(
      new NextRequest(`http://localhost/api/submissions/${sub.id}/share-links`, {
        method: "POST",
        headers: {
          "x-request-id": REQ,
          "content-type": "application/json",
          cookie: operator.cookie,
        },
        body: JSON.stringify({ expiresInDays: 366 }),
      }),
      seg({ id: String(sub.id) }),
    );
    expect(over.status).toBe(400);

    // Malformed JSON — 400, never a silent default-indefinite mint.
    const malformed = await mintRoute(
      new NextRequest(`http://localhost/api/submissions/${sub.id}/share-links`, {
        method: "POST",
        headers: {
          "x-request-id": REQ,
          "content-type": "application/json",
          cookie: operator.cookie,
        },
        body: "{not json",
      }),
      seg({ id: String(sub.id) }),
    );
    expect(malformed.status).toBe(400);
  });

  it("unrelated operator cannot mint (403); PM+ can (201)", async () => {
    // world.userId is the baseline world's own user — not the operator
    // test session's user, which is what makes the deny meaningful.
    expect(world.userId).not.toBe(operator.userId);
    const sub = await makeSubmission(world.userId, world.projectId, world.truckId);

    const denied = await mintRoute(
      authed(`/api/submissions/${sub.id}/share-links`, "POST", operator.cookie),
      seg({ id: String(sub.id) }),
    );
    expect(denied.status).toBe(403);

    await mint(sub.id, manager.cookie);
  });

  it("list never leaks token material", async () => {
    const sub = await makeSubmission(operator.userId, world.projectId, world.truckId);
    await mint(sub.id, operator.cookie);

    const res = await listRoute(
      authed(`/api/submissions/${sub.id}/share-links`, "GET", operator.cookie),
      seg({ id: String(sub.id) }),
    );
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain("tokenHash");
    const rows = JSON.parse(text) as { id: number }[];
    expect(rows.length).toBe(1);
  });

  it("revoke: 204, idempotent (one audit event), kills the public surface", async () => {
    const sub = await makeSubmission(operator.userId, world.projectId, world.truckId);
    const body = await mint(sub.id, operator.cookie);
    const raw = body.path.slice("/share/".length);

    const first = await revokeRoute(
      authed(`/api/share-links/${body.link.id}`, "DELETE", operator.cookie),
      seg({ id: String(body.link.id) }),
    );
    expect(first.status).toBe(204);
    const second = await revokeRoute(
      authed(`/api/share-links/${body.link.id}`, "DELETE", operator.cookie),
      seg({ id: String(body.link.id) }),
    );
    expect(second.status).toBe(204);

    const events = await prisma.event.findMany({
      where: { action: EventAction.share_link_revoked, targetId: sub.id },
    });
    expect(events.length).toBe(1);
    // Snapshot is taken inside the tx after the claim: before/after
    // differ in exactly revokedAt, and neither carries the hash.
    const payload = events[0].payload as {
      before: { revokedAt: string | null };
      after: { revokedAt: string | null };
    };
    expect(payload.before.revokedAt).toBeNull();
    expect(payload.after.revokedAt).not.toBeNull();
    expect(JSON.stringify(payload)).not.toContain("tokenHash");

    // Revoked token no longer resolves anything on the public route.
    const res = await shareBytesRoute(
      new NextRequest(`http://localhost/api/share/${raw}/attachments/1`),
      seg({ token: raw, id: "1" }),
    );
    expect(res.status).toBe(404);
  });

  it("unrelated operator cannot revoke someone else's link (403)", async () => {
    const sub = await makeSubmission(world.userId, world.projectId, world.truckId);
    const body = await mint(sub.id, manager.cookie);

    const denied = await revokeRoute(
      authed(`/api/share-links/${body.link.id}`, "DELETE", operator.cookie),
      seg({ id: String(body.link.id) }),
    );
    expect(denied.status).toBe(403);
  });
});

describe("share links — public byte route", () => {
  /** Non-image attachment (no variant dance) backed by a real file. */
  async function makePdfAttachment(submissionId: number, draftId: number | null = null) {
    counter += 1;
    const rel = path.join("test-share-links", `doc-${process.pid}-${counter}.pdf`);
    const abs = path.join(STORAGE_PATH, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, `%PDF-1.4 share-test ${counter}`);
    blobsToClean.push(abs);
    return prisma.attachment.create({
      data: {
        submissionId,
        draftId,
        category: AttachmentCategory.document,
        filePath: rel,
        fileName: `doc-${counter}.pdf`,
        fileSize: 32,
        fileType: FileType.pdf,
      },
    });
  }

  function bytesReq(raw: string, attachmentId: number | string) {
    return shareBytesRoute(
      new NextRequest(`http://localhost/api/share/${raw}/attachments/${attachmentId}`),
      seg({ token: raw, id: String(attachmentId) }),
    );
  }

  it("valid token serves its submission's attachment (200, bytes intact)", async () => {
    const sub = await makeSubmission(operator.userId, world.projectId, world.truckId);
    const att = await makePdfAttachment(sub.id);
    const { path: sharePath } = await mint(sub.id, operator.cookie);
    const raw = sharePath.slice("/share/".length);

    const res = await bytesReq(raw, att.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(await res.text()).toContain("share-test");
  });

  it("cross-submission attachment id is 404 (capability holder learns nothing)", async () => {
    const shared = await makeSubmission(operator.userId, world.projectId, world.truckId);
    const other = await makeSubmission(world.userId, world.projectId, world.truckId);
    const foreign = await makePdfAttachment(other.id);
    const { path: sharePath } = await mint(shared.id, operator.cookie);
    const raw = sharePath.slice("/share/".length);

    const res = await bytesReq(raw, foreign.id);
    expect(res.status).toBe(404);
  });

  it("draft-scoped attachments never serve (404) — drafts aren't part of the record", async () => {
    const sub = await makeSubmission(operator.userId, world.projectId, world.truckId);
    const draft = await prisma.draftEntry.create({
      data: { submissionId: sub.id, entryType: "note", sortOrder: 0, data: {} },
    });
    const att = await makePdfAttachment(sub.id, draft.id);
    const { path: sharePath } = await mint(sub.id, operator.cookie);
    const raw = sharePath.slice("/share/".length);

    const res = await bytesReq(raw, att.id);
    expect(res.status).toBe(404);
  });

  it("malformed, unknown, and expired tokens are uniform 404s", async () => {
    const sub = await makeSubmission(operator.userId, world.projectId, world.truckId);
    const att = await makePdfAttachment(sub.id);

    // Malformed (wrong shape) and unknown (right shape, no row).
    expect((await bytesReq("not-a-token", att.id)).status).toBe(404);
    expect((await bytesReq("ab".repeat(32), att.id)).status).toBe(404);

    // Expired — planted directly with a past expiresAt.
    const expiredRaw = "cd".repeat(32);
    await prisma.shareLink.create({
      data: {
        tokenHash: hashToken(expiredRaw),
        submissionId: sub.id,
        createdById: operator.userId,
        expiresAt: new Date(Date.now() - 1000),
      },
    });
    expect((await bytesReq(expiredRaw, att.id)).status).toBe(404);
  });
});
