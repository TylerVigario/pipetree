/**
 * Proves the zod-as-SSOT pattern on the lateral-jetting-request form schema:
 * `z.input` is the operator form state, the `.transform` is the form→wire
 * serializer (replacing the old hand-written one), and the reused
 * `refineAccessPointPair` raises per-field errors at the form field paths
 * zodResolver needs. Mirrors lateral-inspection-schema.test.tsx; jetting
 * requests carry no resultCode, so there is no notes refinement to assert.
 */

import { describe, expect, it } from "vitest";
import {
  getLateralJettingRequestDefaults,
  lateralJettingRequestFormSchema,
  type LateralJettingRequestForm,
} from "@/app/(dashboard)/submissions/[id]/entries/lateral-jetting-request";
import { AccessPointType, PipeSystem } from "@/lib/enum-metadata";

function validForm(): LateralJettingRequestForm {
  return {
    ...getLateralJettingRequestDefaults(),
    address: { propertyId: 42 },
    fromType: AccessPointType.M,
    fromId: "",
    toType: AccessPointType.M,
    toId: "",
    reason: "Blockage at 120ft, debris",
  };
}

function pathsOf(result: ReturnType<typeof lateralJettingRequestFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("lateralJettingRequestFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = lateralJettingRequestFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "lateralJettingRequest",
      notes: null,
      lateralJettingRequest: {
        propertyId: 42,
        lateralId: "L1",
        pipeSystem: PipeSystem.sewer,
        fromType: AccessPointType.M,
        fromId: "",
        toType: AccessPointType.M,
        toId: "",
        reason: "Blockage at 120ft, debris",
        dewatering: false,
        plugRequired: false,
      },
    });
  });

  it("flags a missing address on the address field", () => {
    const r = lateralJettingRequestFormSchema.safeParse({
      ...validForm(),
      address: { propertyId: null },
    });
    expect(pathsOf(r)).toContain("address");
  });

  it("flags a missing from access point WITHOUT crashing the AP-pair refinement", () => {
    const r = lateralJettingRequestFormSchema.safeParse({ ...validForm(), fromType: null });
    expect(pathsOf(r)).toContain("fromType");
  });

  it("flags a missing to access point on the toType field", () => {
    const r = lateralJettingRequestFormSchema.safeParse({ ...validForm(), toType: null });
    expect(pathsOf(r)).toContain("toType");
  });

  it("requires an instance id for a numbered AP type (refineAccessPointPair)", () => {
    const r = lateralJettingRequestFormSchema.safeParse({
      ...validForm(),
      fromType: AccessPointType.CO,
      fromId: "",
    });
    expect(pathsOf(r)).toContain("fromId");
  });

  it("flags an empty reason on the reason field", () => {
    const r = lateralJettingRequestFormSchema.safeParse({ ...validForm(), reason: "" });
    expect(pathsOf(r)).toContain("reason");
  });
});
