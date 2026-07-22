/**
 * Unit tests for `currentContext()` + `systemContext()` — the two
 * helpers that materialise the actor + request bundle for
 * `recordEvent()` callers.
 *
 * `currentContext()` is exercised against mocked `getRequestContext`
 * + synthetic ApiContext inputs covering the three actor shapes
 * (session, service_token-resolved, service_token-unresolved).
 * `systemContext()` is a pure value constructor — tested for shape
 * + freshness (returns a new object each call so callers can't
 * mutate a shared one).
 */

import { vi, describe, expect, it } from "vitest";

vi.mock("next/headers", () => ({
  headers: vi.fn(),
}));

import { headers } from "next/headers";
import { EventActorSource } from "@/lib/enum-metadata";
import { currentContext, systemContext } from "@/lib/audit/record-event";
import type { ApiContext } from "@/lib/auth/api-auth";

const mockHeaders = vi.mocked(headers);

function setHeaders(values: Record<string, string>): void {
  mockHeaders.mockResolvedValue(new Headers(values));
}

describe("currentContext", () => {
  it("maps a session ApiContext into a session-actor bundle", async () => {
    setHeaders({
      "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g",
      "x-forwarded-for": "203.0.113.42",
      "user-agent": "Mozilla/5.0",
    });
    const ctx: ApiContext = { source: "session", userId: 5, role: "operator", tokenId: null };

    const { actor, request } = await currentContext(ctx);

    expect(actor).toEqual({
      source: EventActorSource.session,
      userId: 5,
      tokenId: null,
    });
    expect(request).toEqual({
      requestId: "req_01ksdmgmr2f68twhty5g7w6v1g",
      ip: "203.0.113.42",
      userAgent: "Mozilla/5.0",
    });
  });

  it("maps a service-token ApiContext (with resolved userId) into a token-actor bundle", async () => {
    setHeaders({
      "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g",
      "user-agent": "pipetree-truck/1.4.2",
    });
    const ctx: ApiContext = {
      source: "service_token",
      userId: 42,
      role: "service",
      tokenId: 7,
    };

    const { actor } = await currentContext(ctx);

    expect(actor).toEqual({
      source: EventActorSource.service_token,
      userId: 42,
      tokenId: 7,
    });
  });

  it("maps a service-token ApiContext with no resolved userId (null userId) correctly", async () => {
    setHeaders({ "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g" });
    const ctx: ApiContext = {
      source: "service_token",
      userId: null,
      role: "service",
      tokenId: 7,
    };

    const { actor } = await currentContext(ctx);

    expect(actor).toEqual({
      source: EventActorSource.service_token,
      userId: null,
      tokenId: 7,
    });
  });

  it("propagates getRequestContext's throw when the proxy didn't stamp the header", async () => {
    setHeaders({}); // no x-request-id — proxy bypass or out-of-request
    const ctx: ApiContext = { source: "session", userId: 1, role: "admin", tokenId: null };

    await expect(currentContext(ctx)).rejects.toThrow(/x-request-id header missing/);
  });
});

describe("systemContext", () => {
  it("returns a fully-null actor + request bundle with source=system", () => {
    const { actor, request } = systemContext();

    expect(actor).toEqual({
      source: EventActorSource.system,
      userId: null,
      tokenId: null,
    });
    expect(request).toEqual({
      requestId: null,
      ip: null,
      userAgent: null,
    });
  });

  it("returns a fresh object each call (callers cannot mutate a shared instance)", () => {
    const a = systemContext();
    const b = systemContext();
    expect(a).not.toBe(b);
    expect(a.actor).not.toBe(b.actor);
    expect(a.request).not.toBe(b.request);
  });
});
