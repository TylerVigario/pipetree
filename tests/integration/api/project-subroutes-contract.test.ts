/**
 * project sub-route response contracts. The derived/suggestion
 * endpoints now run through respond():
 *   - GET /completion        → projectCompletionResponseSchema { completionPct, daysRemaining }
 *   - GET /access-point-ids  → idSuggestionsResponseSchema { ids }
 *   - POST /properties       → propertyResponseSchema (resolved Property subset)
 * completion + the id suggestions are hand-built (no Prisma payload), so the
 * runtime check is their verification; the property subset also has a
 * compile-time SameShape proof vs the model.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { buildBaselineWorld } from "../../helpers/world";
import { loginAs } from "../../helpers/auth";
import { GET as completionGet } from "@/app/api/projects/[id]/completion/route";
import { GET as accessPointIdsGet } from "@/app/api/projects/[id]/access-point-ids/route";
import { GET as pipeIdsGet } from "@/app/api/projects/[id]/pipe-ids/route";
import {
  POST as propertiesPost,
  GET as propertiesGet,
} from "@/app/api/projects/[id]/properties/route";

function seg(id: number) {
  return { params: Promise.resolve({ id: String(id) }) };
}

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

describe("project sub-route response contracts", () => {
  it("completion → { completionPct, daysRemaining }", async () => {
    const world = await buildBaselineWorld(prisma);
    const { cookie } = await loginAs("manager");
    const res = await completionGet(
      req(`/api/projects/${world.projectId}/completion`, cookie),
      seg(world.projectId),
    );
    expect(res.status).toBe(200);
    const b = (await res.json()) as { completionPct?: unknown; daysRemaining?: unknown };
    expect(typeof b.completionPct).toBe("number");
    expect(b.daysRemaining === null || typeof b.daysRemaining === "number").toBe(true);
  });

  it("access-point-ids → { ids }", async () => {
    const world = await buildBaselineWorld(prisma);
    const { cookie } = await loginAs("manager");
    const res = await accessPointIdsGet(
      req(`/api/projects/${world.projectId}/access-point-ids?type=MH`, cookie),
      seg(world.projectId),
    );
    expect(res.status).toBe(200);
    const b = (await res.json()) as { ids?: unknown };
    expect(Array.isArray(b.ids)).toBe(true);
  });

  it("pipe-ids → { ids } (own validation + aggregation path)", async () => {
    const world = await buildBaselineWorld(prisma);
    const property = await prisma.property.create({
      data: {
        projectId: world.projectId,
        houseNumber: "100",
        streetName: "test st",
        latitude: 0,
        longitude: 0,
      },
    });
    const { cookie } = await loginAs("manager");
    const res = await pipeIdsGet(
      req(
        `/api/projects/${world.projectId}/pipe-ids?pipe=lateral&propertyId=${property.id}`,
        cookie,
      ),
      seg(world.projectId),
    );
    expect(res.status).toBe(200);
    const b = (await res.json()) as { ids?: unknown };
    expect(Array.isArray(b.ids)).toBe(true);
  });

  it("properties → the resolved Property subset", async () => {
    const world = await buildBaselineWorld(prisma);
    const { cookie } = await loginAs("manager");
    const res = await propertiesPost(
      req(`/api/projects/${world.projectId}/properties`, cookie, {
        method: "POST",
        body: {
          houseNumber: "100",
          streetName: "Test St",
          placeId: null,
          latitude: 0,
          longitude: 0,
        },
      }),
      seg(world.projectId),
    );
    expect(res.status).toBe(200);
    const b = (await res.json()) as Record<string, unknown>;
    expect(typeof b.id).toBe("number");
    expect(b.houseNumber).toBe("100");
    expect(typeof b.streetName).toBe("string");
    // Subset only — no projectId / timestamps leak.
    expect(b.projectId).toBeUndefined();
    expect(b.createdAt).toBeUndefined();
  });

  it("GET properties → array of the Property subset (project-property cache source)", async () => {
    const world = await buildBaselineWorld(prisma);
    await prisma.property.createMany({
      data: [
        {
          projectId: world.projectId,
          houseNumber: "100",
          streetName: "Main St",
          latitude: 0,
          longitude: 0,
        },
        {
          projectId: world.projectId,
          houseNumber: "102",
          streetName: "Main St",
          latitude: 0,
          longitude: 0,
        },
      ],
    });
    const { cookie } = await loginAs("manager");
    const res = await propertiesGet(
      req(`/api/projects/${world.projectId}/properties`, cookie),
      seg(world.projectId),
    );
    expect(res.status).toBe(200);
    const b = (await res.json()) as Record<string, unknown>[];
    expect(Array.isArray(b)).toBe(true);
    expect(b).toHaveLength(2);
    expect(typeof b[0].id).toBe("number");
    expect(typeof b[0].houseNumber).toBe("string");
    // Subset only — no projectId / timestamps leak.
    expect(b[0].projectId).toBeUndefined();
    expect(b[0].createdAt).toBeUndefined();
  });

  it("properties → 400 (not a 500 throw) on an empty or malformed body", async () => {
    const world = await buildBaselineWorld(prisma);
    const { cookie } = await loginAs("manager");
    const url = `http://localhost/api/projects/${world.projectId}/properties`;
    const headers = {
      "x-request-id": "req_test0000000000000000000000",
      "content-type": "application/json",
      cookie,
    };
    // Both an empty body ("Unexpected end of JSON input") and syntactically
    // invalid JSON make `request.json()` throw. The `.catch(() => null)` guard
    // must turn each into a clean 400, never a 500. Built directly (the `req`
    // helper JSON-stringifies, so it can't carry a raw malformed body).
    for (const body of [undefined, "{"] as const) {
      const res = await propertiesPost(
        new NextRequest(url, { method: "POST", headers, body }),
        seg(world.projectId),
      );
      expect(res.status, `body=${String(body)}`).toBe(400);
    }
  });
});
