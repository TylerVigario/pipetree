/**
 * Edge-route response contracts (last of Phase A). The Google Places
 * proxy routes (autocomplete/details/reverse-geocode) and password-reset
 * request hit external services / send email, so they're verified by their
 * schemas matching the route literals; the externally-free ones — health and
 * check-availability — are exercised here.
 */

import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { loginAs } from "../../helpers/auth";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as checkGet } from "@/app/api/users/check-availability/route";

describe("edge route response contracts", () => {
  it("health → { status: 'ok' }", async () => {
    const res = await healthGet();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { status?: unknown };
    expect(body.status).toBe("ok");
  });

  it("check-availability → per-field { available }", async () => {
    const { cookie } = await loginAs("admin");
    const username = `nope-${randomUUID().slice(0, 8)}`;
    const req = new NextRequest(
      `http://localhost/api/users/check-availability?username=${username}`,
      { headers: { "x-request-id": "req_test0000000000000000000000", cookie } },
    );
    const res = await checkGet(req, { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const b = (await res.json()) as { username?: { available?: boolean }; email?: unknown };
    expect(b.username).toMatchObject({ available: true }); // unique name ⇒ available
    expect(b.email).toBeUndefined(); // only requested fields are present
  });
});
