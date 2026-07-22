/**
 * clients + trucks response contracts (non-entry clusters). These
 * routes echoed raw Prisma rows; they now run through `respond()` with a
 * per-resource schema. This exercises each path's real payload → 200/201
 * (a schema that rejected real data would 500), and asserts the canonical
 * full-row shape on create/detail/update and the lightweight `{ id, name }`
 * on the lists. Compile-time `SameShape` proofs (client.ts / truck.ts) cover
 * the inverse — a dropped column zod would silently strip.
 */

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { loginAs } from "../../helpers/auth";
import { GET as clientsList, POST as clientsCreate } from "@/app/api/clients/route";
import { PATCH as clientsUpdate } from "@/app/api/clients/[id]/route";
import { GET as trucksList } from "@/app/api/trucks/route";
import { GET as truckGet } from "@/app/api/trucks/[id]/route";

function req(url: string, cookie: string, init?: { method?: string; body?: unknown }) {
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

function seg(id: number) {
  return { params: Promise.resolve({ id: String(id) }) };
}

describe("clients response contract", () => {
  it("POST → full row, PATCH → full row, list → { id, name }", async () => {
    const { cookie } = await loginAs("admin");
    const name = `contract-client-${randomUUID().slice(0, 8)}`;

    const created = await clientsCreate(
      req("/api/clients", cookie, { method: "POST", body: { name } }),
      { params: Promise.resolve({}) },
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as Record<string, unknown>;
    expect(createdBody.id).toBeTypeOf("number");
    expect(createdBody.name).toBe(name);
    expect(createdBody.createdAt).toBeTruthy(); // full row, not the {id,name} option

    const id = createdBody.id as number;
    const renamed = `${name}-v2`;
    const updated = await clientsUpdate(
      req(`/api/clients/${id}`, cookie, { method: "PATCH", body: { name: renamed } }),
      seg(id),
    );
    expect(updated.status).toBe(200);
    expect(((await updated.json()) as Record<string, unknown>).name).toBe(renamed);

    const list = await clientsList(req(`/api/clients?q=${renamed}`, cookie), {
      params: Promise.resolve({}),
    });
    expect(list.status).toBe(200);
    const rows = (await list.json()) as Array<{ id: number; name: string }>;
    expect(rows.some((r) => r.id === id)).toBe(true);
  });
});

describe("trucks response contract", () => {
  // POST/PATCH call revalidateTag("trucks"), which needs Next's request store —
  // absent in the in-process rig (it throws → 500). Those write paths share
  // truckResponseSchema (proven at compile time), and GET[id] exercises that
  // exact schema on a real row at runtime, so seed directly and test the reads.
  it("GET[id] → full row, list → { id, name }", async () => {
    const { cookie } = await loginAs("admin");
    const name = `contract-truck-${randomUUID().slice(0, 8)}`;
    const truck = await prisma.truck.create({ data: { name, friendlyName: "Big Red" } });

    const detail = await truckGet(req(`/api/trucks/${truck.id}`, cookie), seg(truck.id));
    expect(detail.status).toBe(200);
    const detailBody = (await detail.json()) as Record<string, unknown>;
    expect(detailBody.friendlyName).toBe("Big Red");
    expect(detailBody.active).toBe(true);
    // Unified to the full row — GET[id] now carries the timestamps too.
    expect(detailBody.createdAt).toBeTruthy();
    expect(detailBody.updatedAt).toBeTruthy();

    const list = await trucksList(req("/api/trucks", cookie), { params: Promise.resolve({}) });
    expect(list.status).toBe(200);
    const rows = (await list.json()) as Array<{ id: number; name: string }>;
    expect(rows.some((r) => r.id === truck.id)).toBe(true);
  });
});
