/**
 * Layer 2 — GET /api/submissions list conformance (api-conventions.md
 * "Pagination"). Exercises the real handler in process via the harness:
 * real session (loginAs), real DB, real envelope. No mocks.
 *
 * Self-scoped: each case owns its data by creating a fresh project
 * (buildBaselineWorld) and submissions owned by the session user inside
 * it, then filters the list by that projectId — so `pagination.total`
 * reflects exactly this test's rows regardless of what else committed.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { GET } from "@/app/api/submissions/route";

function list(query: string, cookie?: string): Promise<Response> {
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  return GET(new NextRequest(`http://localhost/api/submissions?${query}`, { headers }), {
    params: Promise.resolve({}),
  });
}

interface Envelope {
  data: unknown[];
  pagination: { total: number; limit: number; offset: number };
}

async function read(res: Response): Promise<Envelope> {
  return (await res.json()) as Envelope;
}

// n submissions owned by the (memoized) session user, in a fresh project.
async function seedOwned(n: number): Promise<{ projectId: number; cookie: string }> {
  const session = await loginAs("operator");
  const base = await buildBaselineWorld(prisma);
  const world = { ...base, userId: session.userId };
  for (let i = 0; i < n; i++) await makeSubmission(prisma, world);
  return { projectId: base.projectId, cookie: session.cookie };
}

// n submissions owned by a fresh operator who is NOT the caller, in a fresh project.
async function seedForeign(n: number): Promise<{ projectId: number; ownerId: number }> {
  const base = await buildBaselineWorld(prisma);
  for (let i = 0; i < n; i++) await makeSubmission(prisma, base);
  return { projectId: base.projectId, ownerId: base.userId };
}

describe("GET /api/submissions — list conformance", () => {
  it("rejects an unauthenticated request with 401", async () => {
    expect((await list("")).status).toBe(401);
  });

  it("returns the { data, pagination } envelope scoped to the caller", async () => {
    const { projectId, cookie } = await seedOwned(3);
    const res = await list(`projectId=${projectId}`, cookie);
    expect(res.status).toBe(200);

    const body = await read(res);
    expect(Array.isArray(body.data)).toBe(true);
    expect(body.data).toHaveLength(3);
    expect(body.pagination).toEqual({ total: 3, limit: 25, offset: 0 });
  });

  it("respects limit + offset and reports the full total across pages", async () => {
    const { projectId, cookie } = await seedOwned(3);

    const page1 = await read(await list(`projectId=${projectId}&limit=2`, cookie));
    expect(page1.data).toHaveLength(2);
    expect(page1.pagination).toEqual({ total: 3, limit: 2, offset: 0 });

    const page2 = await read(await list(`projectId=${projectId}&limit=2&offset=2`, cookie));
    expect(page2.data).toHaveLength(1);
    expect(page2.pagination).toEqual({ total: 3, limit: 2, offset: 2 });
  });

  it("clamps a junk limit to the default rather than erroring", async () => {
    const { projectId, cookie } = await seedOwned(1);
    const res = await list(`projectId=${projectId}&limit=banana`, cookie);
    expect(res.status).toBe(200);
    expect((await read(res)).pagination.limit).toBe(25);
  });

  it("a PM sees submissions they don't own (scope = all)", async () => {
    const { projectId } = await seedForeign(2);
    const { cookie } = await loginAs("manager");
    const body = await read(await list(`projectId=${projectId}`, cookie));
    // The manager owns none of these; with PM scope = all, they still appear.
    expect(body.pagination.total).toBe(2);
  });

  it("an operator sees only their own, not another operator's, in the same project", async () => {
    const base = await buildBaselineWorld(prisma);
    await makeSubmission(prisma, base); // owned by the baseline operator
    await makeSubmission(prisma, base);
    const op = await loginAs("operator");
    await makeSubmission(prisma, { ...base, userId: op.userId }); // owned by the caller

    const body = await read(await list(`projectId=${base.projectId}`, op.cookie));
    expect(body.pagination.total).toBe(1); // own only — the two foreign ones are excluded
  });

  it("filters by dateFrom / dateTo query params", async () => {
    const session = await loginAs("operator");
    const base = await buildBaselineWorld(prisma);
    const world = { ...base, userId: session.userId };
    await makeSubmission(prisma, world, { date: new Date(Date.UTC(2026, 4, 1)) }); // May 1
    await makeSubmission(prisma, world, { date: new Date(Date.UTC(2026, 5, 1)) }); // Jun 1

    const body = await read(
      await list(
        `projectId=${base.projectId}&dateFrom=2026-04-01&dateTo=2026-05-15`,
        session.cookie,
      ),
    );
    expect(body.pagination.total).toBe(1); // May 1 in range, Jun 1 out
  });

  it("filters by operatorIds query param", async () => {
    const { projectId, ownerId } = await seedForeign(2);
    const { cookie } = await loginAs("manager"); // PM scope = all, narrowed by the filter

    const matched = await read(await list(`projectId=${projectId}&operatorIds=${ownerId}`, cookie));
    expect(matched.pagination.total).toBe(2);

    const none = await read(await list(`projectId=${projectId}&operatorIds=999999`, cookie));
    expect(none.pagination.total).toBe(0);
  });

  it("ignores an unparseable date filter rather than erroring", async () => {
    const { projectId, cookie } = await seedOwned(1);
    const res = await list(`projectId=${projectId}&dateFrom=banana`, cookie);
    expect(res.status).toBe(200); // not a 500 from an Invalid Date reaching Prisma
    expect((await read(res)).pagination.total).toBe(1); // junk bound dropped
  });
});
