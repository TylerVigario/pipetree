/**
 * projects response contracts (non-entry clusters). The routes ran
 * through `respond()` with per-shape schemas: the list `{ id, name }` option
 * array, the deliberately-thin GET[id] `{ id, name, client }` summary, and the
 * full row on POST/PATCH. POST/PATCH call revalidateTag (needs Next's request
 * store, absent in the in-process rig), so this seeds via buildBaselineWorld
 * and exercises the read contracts; the write paths share the compile-proven
 * projectResponseSchema.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { loginAs } from "../../helpers/auth";
import { GET as projectsList } from "@/app/api/projects/route";
import { GET as projectGet } from "@/app/api/projects/[id]/route";

function get(url: string, cookie: string): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    headers: { "x-request-id": "req_test0000000000000000000000", cookie },
  });
}

function seg(id: number) {
  return { params: Promise.resolve({ id: String(id) }) };
}

describe("projects response contract", () => {
  it("GET[id] → { id, name, client }, list → { id, name }", async () => {
    const world = await buildBaselineWorld(prisma);
    const { cookie } = await loginAs("admin");
    const proj = await prisma.project.findUnique({ where: { id: world.projectId } });

    const detail = await projectGet(
      get(`/api/projects/${world.projectId}`, cookie),
      seg(world.projectId),
    );
    expect(detail.status).toBe(200);
    const d = (await detail.json()) as {
      id?: number;
      name?: unknown;
      client?: { id?: number; name?: unknown };
    };
    expect(d.id).toBe(world.projectId);
    expect(d.client?.id).toBeTypeOf("number");
    expect(d.client?.name).toBeTruthy();

    const list = await projectsList(
      get(`/api/projects?q=${encodeURIComponent(proj!.name)}`, cookie),
      { params: Promise.resolve({}) },
    );
    expect(list.status).toBe(200);
    const rows = (await list.json()) as Array<{ id: number; name: string }>;
    const row = rows.find((r) => r.id === world.projectId);
    expect(row).toBeTruthy();
    expect(row?.name).toBe(proj!.name);
  });
});
