/**
 * POST /api/submissions + PATCH /api/submissions/[id] — the submission
 * *header* response contract. Before the contract layer the
 * three write paths disagreed: POST returned the header-with-relations,
 * PATCH returned a bare row (no user/project/truck/collaborators), and the
 * PATCH no-op returned only the patched fields. `respond(schema, …)` now
 * forces all three through one `submissionHeaderResponseSchema`, so this
 * guards that every path returns the same canonical shape — the relation
 * keys being present is the bare-row / snapshot regression guard.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { POST, GET } from "@/app/api/submissions/route";
import { PATCH } from "@/app/api/submissions/[id]/route";

function seg(id: number) {
  return { params: Promise.resolve({ id: String(id) }) };
}

function post(body: unknown, cookie: string): Promise<Response> {
  const req = new NextRequest("http://localhost/api/submissions", {
    method: "POST",
    headers: {
      "x-request-id": "req_test0000000000000000000000",
      "content-type": "application/json",
      cookie,
    },
    body: JSON.stringify(body),
  });
  return POST(req, { params: Promise.resolve({}) });
}

function patch(id: number, body: unknown, cookie: string): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/submissions/${id}`, {
    method: "PATCH",
    headers: {
      "x-request-id": "req_test0000000000000000000000",
      "content-type": "application/json",
      cookie,
    },
    body: JSON.stringify(body),
  });
  return PATCH(req, seg(id));
}

/** The relation keys that distinguish the canonical header from a bare row. */
function expectCanonicalHeader(body: Record<string, unknown>) {
  expect(typeof body.id).toBe("number");
  expect(body.workDate).toBeTruthy();
  expect(typeof body.status).toBe("string");
  for (const rel of ["user", "project", "truck"] as const) {
    const r = body[rel] as { id?: unknown } | null;
    expect(typeof r?.id).toBe("number");
  }
  expect(Array.isArray(body.collaborators)).toBe(true);
}

describe("submission header response contract", () => {
  it("POST returns the canonical header", async () => {
    const world = await buildBaselineWorld(prisma);
    const { cookie } = await loginAs("manager");

    const res = await post(
      { workDate: "2026-08-03", projectId: world.projectId, truckId: world.truckId },
      cookie,
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as Record<string, unknown>;
    expectCanonicalHeader(body);
  });

  it("PATCH (real update) returns the canonical header — with relations, not a bare row", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world); // notes: null
    const { cookie } = await loginAs("manager");

    const res = await patch(sub.id, { patches: { notes: { from: null, to: "edited" } } }, cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expectCanonicalHeader(body);
    expect(body.notes).toBe("edited");
  });

  it("PATCH no-op returns the canonical header, not a partial snapshot", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const { cookie } = await loginAs("manager");

    // Empty patch set ⇒ no write, no audit — but still the full header.
    const res = await patch(sub.id, { patches: {} }, cookie);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expectCanonicalHeader(body);
  });

  it("GET list returns the { data, pagination } envelope of list items", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const { cookie } = await loginAs("manager");

    const req = new NextRequest(`http://localhost/api/submissions?projectId=${world.projectId}`, {
      headers: { "x-request-id": "req_test0000000000000000000000", cookie },
    });
    const res = await GET(req, { params: Promise.resolve({}) });
    expect(res.status).toBe(200);

    const body = (await res.json()) as {
      data: Array<{
        id: number;
        user?: unknown;
        project?: unknown;
        truck?: unknown;
        _count?: { entries?: number };
      }>;
      pagination: { total?: unknown; limit?: unknown; offset?: unknown };
    };
    expect(Array.isArray(body.data)).toBe(true);
    expect(typeof body.pagination.total).toBe("number");
    expect(typeof body.pagination.limit).toBe("number");
    expect(typeof body.pagination.offset).toBe("number");

    const row = body.data.find((d) => d.id === sub.id);
    expect(row).toBeTruthy();
    expect(row?.user).toBeTruthy();
    expect(row?.project).toBeTruthy();
    expect(row?.truck).toBeTruthy();
    expect(typeof row?._count?.entries).toBe("number");
  });
});
