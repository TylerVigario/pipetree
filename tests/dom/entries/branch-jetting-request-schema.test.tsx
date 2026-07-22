/**
 * Proves the zod-as-SSOT pattern on the branch-jetting-request form schema:
 * `z.input` is the operator form state, the `.transform` is the form→wire
 * serializer (replacing the old hand-written one), and the reused
 * `refineAccessPointPair` raises per-field errors at the form field paths
 * zodResolver needs. Mirrors lateral-inspection-schema.test.tsx; jetting
 * requests carry no resultCode, so there is no notes refinement to assert.
 */

import { describe, expect, it } from "vitest";
import {
  getBranchJettingRequestDefaults,
  branchJettingRequestFormSchema,
  type BranchJettingRequestForm,
} from "@/app/(dashboard)/submissions/[id]/entries/branch-jetting-request";
import { AccessPointType, PipeSystem } from "@/lib/enum-metadata";

function validForm(): BranchJettingRequestForm {
  return {
    ...getBranchJettingRequestDefaults(),
    address: { propertyId: 42 },
    fromType: AccessPointType.M,
    fromId: "",
    toType: AccessPointType.M,
    toId: "",
    reason: "Blockage at 120ft, debris",
  };
}

function pathsOf(result: ReturnType<typeof branchJettingRequestFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("branchJettingRequestFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = branchJettingRequestFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "branchJettingRequest",
      notes: null,
      branchJettingRequest: {
        propertyId: 42,
        lateralId: "L1",
        branchId: "B1",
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
    const r = branchJettingRequestFormSchema.safeParse({
      ...validForm(),
      address: { propertyId: null },
    });
    expect(pathsOf(r)).toContain("address");
  });

  it("flags a missing from access point WITHOUT crashing the AP-pair refinement", () => {
    const r = branchJettingRequestFormSchema.safeParse({ ...validForm(), fromType: null });
    expect(pathsOf(r)).toContain("fromType");
  });

  it("flags a missing to access point on the toType field", () => {
    const r = branchJettingRequestFormSchema.safeParse({ ...validForm(), toType: null });
    expect(pathsOf(r)).toContain("toType");
  });

  it("requires an instance id for a numbered AP type (refineAccessPointPair)", () => {
    const r = branchJettingRequestFormSchema.safeParse({
      ...validForm(),
      fromType: AccessPointType.CO,
      fromId: "",
    });
    expect(pathsOf(r)).toContain("fromId");
  });

  it("flags an empty reason on the reason field", () => {
    const r = branchJettingRequestFormSchema.safeParse({ ...validForm(), reason: "" });
    expect(pathsOf(r)).toContain("reason");
  });
});
