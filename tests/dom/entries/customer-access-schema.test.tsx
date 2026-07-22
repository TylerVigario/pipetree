/**
 * Customer-access form schema as zod-as-SSOT (mirrors the
 * lateral-inspection-schema template): `z.input` is the operator form
 * state, the `.transform` is the form→wire serializer (replacing the old
 * hand-written one), and the reused `refineScheduledAccess` raises the
 * per-field error at the form field path zodResolver needs.
 */

import { describe, expect, it } from "vitest";
import {
  customerAccessFormSchema,
  getCustomerAccessDefaults,
  type CustomerAccessForm,
} from "@/app/(dashboard)/submissions/[id]/entries/customer-access";
import { AccessOutcome } from "@/lib/enum-metadata";

function validForm(): CustomerAccessForm {
  return {
    ...getCustomerAccessDefaults(),
    address: { propertyId: 42 },
  };
}

function pathsOf(result: ReturnType<typeof customerAccessFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("customerAccessFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = customerAccessFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "customerAccess",
      notes: null,
      customerAccess: {
        propertyId: 42,
        outcome: AccessOutcome.no_answer,
        scheduledReturn: null,
        contactName: null,
        contactPhone: null,
      },
    });
  });

  it("flags a missing address on the address field", () => {
    const r = customerAccessFormSchema.safeParse({ ...validForm(), address: { propertyId: null } });
    expect(pathsOf(r)).toContain("address");
  });

  it("requires a scheduled return when outcome is scheduled (refineScheduledAccess)", () => {
    const r = customerAccessFormSchema.safeParse({
      ...validForm(),
      outcome: AccessOutcome.scheduled,
      scheduledReturn: null,
    });
    expect(pathsOf(r)).toContain("scheduledReturn");
    if (!r.success) {
      expect(r.error.issues.find((i) => i.path.join(".") === "scheduledReturn")?.message).toBe(
        "Scheduled return is required when outcome is Scheduled",
      );
    }
  });

  it("passes the scheduled return through when outcome is scheduled", () => {
    const r = customerAccessFormSchema.parse({
      ...validForm(),
      outcome: AccessOutcome.scheduled,
      scheduledReturn: "2026-07-01T09:00",
    });
    expect(r.customerAccess.scheduledReturn).toBe("2026-07-01T09:00");
  });

  it("clears a stray scheduled return when outcome is not scheduled", () => {
    const r = customerAccessFormSchema.parse({
      ...validForm(),
      outcome: AccessOutcome.no_answer,
      scheduledReturn: "2026-07-01T09:00",
    });
    expect(r.customerAccess.scheduledReturn).toBeNull();
  });

  // Client/wire parity: the form enforces the SAME HH:mm / date-time formats
  // the wire schema requires (both reuse attemptTimeSchema / scheduledReturnSchema),
  // so the client can't emit a body the server would reject.
  it("flags an empty attemptTime (wire requires HH:mm)", () => {
    const r = customerAccessFormSchema.safeParse({ ...validForm(), attemptTime: "" });
    expect(pathsOf(r)).toContain("attemptTime");
  });

  it("flags a malformed attemptTime", () => {
    const r = customerAccessFormSchema.safeParse({ ...validForm(), attemptTime: "25:99" });
    expect(pathsOf(r)).toContain("attemptTime");
  });

  it("flags a malformed scheduled return when outcome is scheduled", () => {
    const r = customerAccessFormSchema.safeParse({
      ...validForm(),
      outcome: AccessOutcome.scheduled,
      scheduledReturn: "07/01/2026 9am",
    });
    expect(pathsOf(r)).toContain("scheduledReturn");
  });

  it("flags an unreal calendar date in the scheduled return", () => {
    const r = customerAccessFormSchema.safeParse({
      ...validForm(),
      outcome: AccessOutcome.scheduled,
      scheduledReturn: "2026-02-31T09:00",
    });
    expect(pathsOf(r)).toContain("scheduledReturn");
  });
});
