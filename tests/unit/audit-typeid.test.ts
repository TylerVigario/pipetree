/**
 * Unit tests for the audit-subsystem TypeID generators.
 *
 * Covers the two prefixes the audit system uses today (`evt_` and
 * `req_`), the lexical/sort properties the rest of the system relies
 * on (length, sortability), and the uniqueness invariant. The
 * underlying typeid-js + uuid-v7 implementations have their own
 * tests; this file confirms our wrappers don't drop any of that.
 */

import { describe, expect, it } from "vitest";
import { newEventId, newRequestId } from "@/lib/audit/typeid";

describe("newEventId", () => {
  it("returns an `evt_` prefixed string with the canonical TypeID length", () => {
    const id = newEventId();
    expect(id).toMatch(/^evt_[0-9a-z]{26}$/);
    // 3-char prefix + underscore + 26-char base32 = 30
    expect(id).toHaveLength(30);
  });

  it("returns a different id on every call", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 100; i++) ids.add(newEventId());
    expect(ids.size).toBe(100);
  });

  it("returns ids that lexically sort by time-of-generation (UUIDv7 k-sortable)", () => {
    const a = newEventId();
    // Tiny delay so UUIDv7's millisecond clock advances at least once.
    // Synchronous spin — 5ms is well above the ms tick.
    const stop = Date.now() + 5;
    while (Date.now() < stop) {
      /* spin */
    }
    const b = newEventId();
    expect(a < b).toBe(true);
  });
});

describe("newRequestId", () => {
  it("returns a `req_` prefixed string with the canonical TypeID length", () => {
    const id = newRequestId();
    expect(id).toMatch(/^req_[0-9a-z]{26}$/);
    expect(id).toHaveLength(30);
  });

  it("returns a different id on every call", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 100; i++) ids.add(newRequestId());
    expect(ids.size).toBe(100);
  });
});

describe("evt_ and req_ prefixes are independent namespaces", () => {
  it("a req_ id never collides with an evt_ id by string", () => {
    // Trivially true because of the prefix, but exercising the
    // contract documents the invariant for future readers.
    const evt = newEventId();
    const req = newRequestId();
    expect(evt.startsWith("evt_")).toBe(true);
    expect(req.startsWith("req_")).toBe(true);
    expect(evt).not.toBe(req);
  });
});
