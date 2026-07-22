/**
 * Wire-input contract for customer-access creates.
 *
 * The operator sends civil time (`attemptTime` HH:mm) + an optional local
 * `scheduledReturn` (YYYY-MM-DDTHH:mm); the server resolves both to instants
 * (see docs/entry/entry-storage.md). These pin the input gate so a bare API
 * caller can't smuggle in a shape the server would silently misinterpret —
 * notably an overflowed calendar date (`2026-02-31`) that `Date` rolls forward.
 */

import { describe, expect, it } from "vitest";
import { customerAccessCreateSchema } from "@/lib/submissions/entries/customer-access";
import { AccessOutcome } from "@/lib/enum-metadata";

function body(customerAccess: Record<string, unknown>) {
  return { notes: null, customerAccess };
}

const validNoAnswer = {
  propertyId: 1,
  attemptTime: "07:55",
  outcome: AccessOutcome.no_answer,
  scheduledReturn: null,
  contactName: null,
  contactPhone: null,
};

describe("customerAccessCreateSchema", () => {
  it("accepts a HH:mm attemptTime", () => {
    expect(customerAccessCreateSchema.safeParse(body(validNoAnswer)).success).toBe(true);
  });

  it("rejects a non-HH:mm attemptTime (e.g. an ISO instant)", () => {
    expect(
      customerAccessCreateSchema.safeParse(body({ ...validNoAnswer, attemptTime: "25:00" }))
        .success,
    ).toBe(false);
    expect(
      customerAccessCreateSchema.safeParse(
        body({ ...validNoAnswer, attemptTime: "2026-06-02T07:55:00.000Z" }),
      ).success,
    ).toBe(false);
  });

  it("accepts a real scheduledReturn when outcome is scheduled", () => {
    expect(
      customerAccessCreateSchema.safeParse(
        body({
          ...validNoAnswer,
          outcome: AccessOutcome.scheduled,
          scheduledReturn: "2026-06-05T14:30",
        }),
      ).success,
    ).toBe(true);
  });

  it("rejects an overflowed calendar date that Date would roll forward", () => {
    // 2026-02-31 silently becomes 2026-03-03 via Date normalization — the gate
    // must reject it rather than store an unintended instant.
    expect(
      customerAccessCreateSchema.safeParse(
        body({
          ...validNoAnswer,
          outcome: AccessOutcome.scheduled,
          scheduledReturn: "2026-02-31T10:00",
        }),
      ).success,
    ).toBe(false);
  });

  it("requires scheduledReturn when outcome is scheduled", () => {
    expect(
      customerAccessCreateSchema.safeParse(
        body({ ...validNoAnswer, outcome: AccessOutcome.scheduled, scheduledReturn: null }),
      ).success,
    ).toBe(false);
  });
});
