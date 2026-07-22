/**
 * users response contracts (non-entry clusters). User carries
 * auth-plugin fields (`banned`, `banReason`, `emailVerified`,
 * `displayUsername`, `name`, `image`, …) that must never reach the wire.
 * Every read/write now runs through respond(userResponseSchema), which strips
 * to the curated shape. This asserts the curated fields are present AND the
 * sensitive ones are absent across the list, GET[id], and the no-op PATCH —
 * the path that previously echoed the whole row (`findUnique` with no select).
 * Compile-time SameShape (user.ts) covers a dropped curated column.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { loginAs } from "../../helpers/auth";
import { GET as usersList } from "@/app/api/users/route";
import { GET as userGet, PATCH as userPatch } from "@/app/api/users/[id]/route";

// Auth-plugin / sensitive columns that must NOT appear on the wire.
const FORBIDDEN = [
  "banned",
  "banReason",
  "banExpires",
  "emailVerified",
  "displayUsername",
  "name",
  "image",
  "updatedAt",
] as const;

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

function seg(id: number) {
  return { params: Promise.resolve({ id: String(id) }) };
}

function expectCurated(u: Record<string, unknown>) {
  expect(u.username).toBeTruthy();
  expect(u.email).toBeTruthy();
  expect(typeof u.role).toBe("string");
  for (const k of FORBIDDEN) expect(u[k]).toBeUndefined();
}

describe("users response contract", () => {
  it("list, GET[id], and no-op PATCH return the curated shape — no auth-plugin leak", async () => {
    const { cookie: admin } = await loginAs("admin");
    const { userId: targetId } = await loginAs("operator");

    const list = await usersList(req("/api/users", admin), { params: Promise.resolve({}) });
    expect(list.status).toBe(200);
    const rows = (await list.json()) as Array<Record<string, unknown>>;
    const row = rows.find((r) => r.id === targetId);
    expect(row).toBeTruthy();
    expectCurated(row!);

    const detail = await userGet(req(`/api/users/${targetId}`, admin), seg(targetId));
    expect(detail.status).toBe(200);
    expectCurated((await detail.json()) as Record<string, unknown>);

    // Empty body ⇒ no-op path: re-reads through the curated select (used to
    // echo the whole row). No adminUpdateUser call, so no shared-state mutation.
    const noop = await userPatch(
      req(`/api/users/${targetId}`, admin, { method: "PATCH", body: {} }),
      seg(targetId),
    );
    expect(noop.status).toBe(200);
    expectCurated((await noop.json()) as Record<string, unknown>);
  });
});
