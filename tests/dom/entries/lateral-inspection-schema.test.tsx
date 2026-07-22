/**
 * Proves the zod-as-SSOT pattern on the lateral-inspection form schema:
 * `z.input` is the operator form state, the `.transform` is the form→wire
 * serializer (replacing the old hand-written one), and the reused
 * refinements raise per-field errors at the form field paths zodResolver
 * needs. This is the template every other kind's schema follows.
 */

import { describe, expect, it } from "vitest";
import {
  getLateralInspectionDefaults,
  lateralInspectionFormSchema,
  type LateralInspectionForm,
} from "@/app/(dashboard)/submissions/[id]/entries/lateral-inspection";
import { AccessPointType, BranchTapObligationLevel, ResultCode } from "@/lib/enum-metadata";

function validForm(): LateralInspectionForm {
  return {
    ...getLateralInspectionDefaults(),
    address: { propertyId: 42 },
    fromType: AccessPointType.M,
    fromId: "",
    toType: AccessPointType.M,
    toId: "",
    resultCode: ResultCode.success,
    distance: 50,
  };
}

function pathsOf(result: ReturnType<typeof lateralInspectionFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("lateralInspectionFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = lateralInspectionFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "lateralInspection",
      notes: null,
      lateralInspection: {
        propertyId: 42,
        distance: 50,
        resultCode: ResultCode.success,
        fromType: AccessPointType.M,
        toType: AccessPointType.M,
        depthFrom: null,
        depthTo: null,
        branches: [],
      },
    });
  });

  it("coerces optional depth UiNumbers — number stays, '' → null", () => {
    const r = lateralInspectionFormSchema.parse({ ...validForm(), depthFrom: 12, depthTo: "" });
    expect(r.lateralInspection.depthFrom).toBe(12);
    expect(r.lateralInspection.depthTo).toBeNull();
  });

  it("flags a missing result on the resultCode field", () => {
    const r = lateralInspectionFormSchema.safeParse({ ...validForm(), resultCode: null });
    expect(pathsOf(r)).toContain("resultCode");
    if (!r.success) {
      expect(r.error.issues.find((i) => i.path.join(".") === "resultCode")?.message).toBe(
        "Result is required",
      );
    }
  });

  it("flags a missing from access point WITHOUT crashing the AP-pair refinement", () => {
    const r = lateralInspectionFormSchema.safeParse({ ...validForm(), fromType: null });
    expect(pathsOf(r)).toContain("fromType");
  });

  it("flags an empty distance on the distance field", () => {
    const r = lateralInspectionFormSchema.safeParse({ ...validForm(), distance: "" });
    expect(pathsOf(r)).toContain("distance");
  });

  it("flags a missing address on the address field", () => {
    const r = lateralInspectionFormSchema.safeParse({
      ...validForm(),
      address: { propertyId: null },
    });
    expect(pathsOf(r)).toContain("address");
  });

  it("requires an instance id for a numbered AP type (refineAccessPointPair)", () => {
    const r = lateralInspectionFormSchema.safeParse({
      ...validForm(),
      fromType: AccessPointType.CO,
      fromId: "",
    });
    expect(pathsOf(r)).toContain("fromId");
  });

  it("requires notes when result is questionable (refineResultNotes)", () => {
    const r = lateralInspectionFormSchema.safeParse({
      ...validForm(),
      resultCode: ResultCode.questionable,
      notes: null,
    });
    expect(pathsOf(r)).toContain("notes");
  });

  it("flags an empty branch location at branches.0.location", () => {
    const r = lateralInspectionFormSchema.safeParse({
      ...validForm(),
      branches: [
        {
          address: { propertyId: 7 },
          building: null,
          branchId: "B1",
          location: "",
          branchObligationLevel: BranchTapObligationLevel.requested,
        },
      ],
    });
    expect(pathsOf(r)).toContain("branches.0.location");
  });
});
