/**
 * service-tokens response contracts (non-entry clusters). ServiceToken
 * carries `keyHash` (the bcrypt hash) which must never reach the wire. POST
 * returns a creation receipt with the one-time raw `token`; GET returns
 * metadata only. Both run through respond() with distinct schemas. This
 * asserts the raw token is present on create, the hash is absent everywhere,
 * and the list carries metadata but not the token. Compile-time SameShape
 * (service-token.ts) covers the column set.
 */

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { loginAs } from "../../helpers/auth";
import { GET as tokensList, POST as tokensCreate } from "@/app/api/service-tokens/route";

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

describe("service-tokens response contract", () => {
  it("POST returns the raw token once (no hash); list returns metadata (no hash, no token)", async () => {
    const { cookie } = await loginAs("admin");
    const name = `contract-token-${randomUUID().slice(0, 8)}`;

    const created = await tokensCreate(
      req("/api/service-tokens", cookie, { method: "POST", body: { name } }),
      { params: Promise.resolve({}) },
    );
    expect(created.status).toBe(201);
    const c = (await created.json()) as Record<string, unknown>;
    expect(typeof c.id).toBe("number");
    expect(c.name).toBe(name);
    expect(typeof c.token).toBe("string");
    expect((c.token as string).startsWith("vst_")).toBe(true);
    expect(c.keyHash).toBeUndefined();
    expect(c.keyPrefix).toBeTruthy();

    const list = await tokensList(req("/api/service-tokens", cookie), {
      params: Promise.resolve({}),
    });
    expect(list.status).toBe(200);
    const rows = (await list.json()) as Array<Record<string, unknown>>;
    const row = rows.find((r) => r.id === c.id);
    expect(row).toBeTruthy();
    // Metadata present, but never the hash or the raw token.
    expect(row?.keyPrefix).toBeTruthy();
    expect(row?.active).toBe(true);
    expect(row?.keyHash).toBeUndefined();
    expect(row?.token).toBeUndefined();
  });
});
