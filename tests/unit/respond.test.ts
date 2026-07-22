/**
 * `respond` — the response-contract primitive. It parses data
 * through a zod schema before sending: STRIPS the payload to exactly the
 * contract (killing the raw-row echo) and 500s — a server bug, never a
 * 4xx — when the data doesn't satisfy the schema (drift fails loudly).
 */

import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { respond } from "@/lib/api/respond";

const schema = z.object({
  id: z.number().int(),
  name: z.string(),
  nested: z.object({ keep: z.boolean() }),
});

describe("respond", () => {
  it("strips keys outside the contract (top-level and nested)", async () => {
    const res = respond(schema, {
      id: 1,
      name: "ok",
      nested: { keep: true, secret: "leak" },
      internalToken: "leak",
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ id: 1, name: "ok", nested: { keep: true } });
  });

  it("500s with an RFC-9457 body when data violates the contract", async () => {
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = respond(schema, { id: "not-a-number", name: "x", nested: { keep: true } });
    expect(res.status).toBe(500);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe(500);
    expect(body.title).toBe("Internal Error");
    // A contract violation is OUR bug — it never surfaces as a 4xx.
    expect(Number(body.status)).toBeGreaterThanOrEqual(500);
    errSpy.mockRestore();
  });

  it("passes ResponseInit through (e.g. a 201 status)", () => {
    const res = respond(schema, { id: 1, name: "ok", nested: { keep: true } }, { status: 201 });
    expect(res.status).toBe(201);
  });

  it("accepts response transforms (input type != output type) — the temporal formatting mechanism", async () => {
    // A Date in, a YYYY-MM-DD string out — proves the generic ranges over
    // the schema, not its output, so transformed schemas aren't rejected.
    const dateContract = z.object({
      when: z.date().transform((d) => d.toISOString().slice(0, 10)),
    });
    const res = respond(dateContract, { when: new Date("2026-07-15T12:00:00Z") });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.when).toBe("2026-07-15");
  });
});
