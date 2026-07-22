/**
 * Unit tests for `getRequestContext` — the audit-subsystem reader
 * for the per-request middleware-stamped context.
 *
 * Mocks `next/headers` (server-only API not available in vitest's
 * node env) to exercise the header-extraction logic:
 *   - x-request-id present → returned verbatim
 *   - x-request-id missing → throws (misconfiguration is loud)
 *   - x-forwarded-for first hop → ip
 *   - x-real-ip fallback when x-forwarded-for absent
 *   - both missing → ip null
 *   - user-agent passes through
 */

import { vi, describe, expect, it } from "vitest";

vi.mock("next/headers", () => ({
  headers: vi.fn(),
}));

import { headers } from "next/headers";
import { getRequestContext } from "@/lib/audit/request-context";

const mockHeaders = vi.mocked(headers);

function setHeaders(values: Record<string, string>): void {
  mockHeaders.mockResolvedValue(new Headers(values));
}

describe("getRequestContext", () => {
  it("returns the middleware-stamped request id", async () => {
    setHeaders({
      "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g",
      "user-agent": "Mozilla/5.0",
    });
    const ctx = await getRequestContext();
    expect(ctx.requestId).toBe("req_01ksdmgmr2f68twhty5g7w6v1g");
  });

  it("throws when x-request-id is missing — loud misconfiguration, points at the two real causes", async () => {
    setHeaders({ "user-agent": "Mozilla/5.0" });
    const promise = getRequestContext();
    await expect(promise).rejects.toThrow(/x-request-id header missing/);
    // The error must surface both root causes (bypassed proxy vs.
    // out-of-request-scope code) so the reader knows whether to fix
    // the matcher or construct the context manually.
    await expect(promise).rejects.toThrow(/src\/proxy\.ts/);
    await expect(promise).rejects.toThrow(/outside a request scope/);
  });

  it("extracts the first ip from x-forwarded-for", async () => {
    setHeaders({
      "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g",
      "x-forwarded-for": "203.0.113.42, 10.0.0.1, 10.0.0.2",
    });
    const ctx = await getRequestContext();
    expect(ctx.ip).toBe("203.0.113.42");
  });

  it("trims whitespace from the first x-forwarded-for entry", async () => {
    setHeaders({
      "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g",
      "x-forwarded-for": "  198.51.100.7  , 10.0.0.1",
    });
    const ctx = await getRequestContext();
    expect(ctx.ip).toBe("198.51.100.7");
  });

  it("falls back to x-real-ip when x-forwarded-for is absent", async () => {
    setHeaders({
      "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g",
      "x-real-ip": "192.0.2.99",
    });
    const ctx = await getRequestContext();
    expect(ctx.ip).toBe("192.0.2.99");
  });

  it("prefers x-forwarded-for over x-real-ip when both are present", async () => {
    setHeaders({
      "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g",
      "x-forwarded-for": "203.0.113.42",
      "x-real-ip": "192.0.2.99",
    });
    const ctx = await getRequestContext();
    expect(ctx.ip).toBe("203.0.113.42");
  });

  it("returns null ip when no proxy header is set", async () => {
    setHeaders({ "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g" });
    const ctx = await getRequestContext();
    expect(ctx.ip).toBeNull();
  });

  it("coerces a malformed x-forwarded-for value to null (would break Event.ip INET cast)", async () => {
    setHeaders({
      "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g",
      "x-forwarded-for": "not-an-ip, also-not-an-ip",
    });
    const ctx = await getRequestContext();
    expect(ctx.ip).toBeNull();
  });

  it("coerces a malformed x-real-ip value to null", async () => {
    setHeaders({
      "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g",
      "x-real-ip": "definitely-not-an-ip",
    });
    const ctx = await getRequestContext();
    expect(ctx.ip).toBeNull();
  });

  it("accepts a valid IPv6 address via x-forwarded-for", async () => {
    setHeaders({
      "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g",
      "x-forwarded-for": "2001:db8::1, 10.0.0.1",
    });
    const ctx = await getRequestContext();
    expect(ctx.ip).toBe("2001:db8::1");
  });

  it("returns the user-agent verbatim", async () => {
    setHeaders({
      "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g",
      "user-agent": "pipetree-truck-companion/1.4.2 (ipad; ios 18)",
    });
    const ctx = await getRequestContext();
    expect(ctx.userAgent).toBe("pipetree-truck-companion/1.4.2 (ipad; ios 18)");
  });

  it("returns null user-agent when the client didn't send one", async () => {
    setHeaders({ "x-request-id": "req_01ksdmgmr2f68twhty5g7w6v1g" });
    const ctx = await getRequestContext();
    expect(ctx.userAgent).toBeNull();
  });
});
