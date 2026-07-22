/**
 * Proves the zod-as-SSOT pattern on the branch-inspection form schema:
 * `z.input` is the operator form state, the `.transform` is the form→wire
 * serializer (replacing the old hand-written one), and the reused
 * refinements raise per-field errors at the form field paths zodResolver
 * needs. Mirrors the lateral-inspection schema test (the template).
 */

import { describe, expect, it } from "vitest";
import {
  branchInspectionFormSchema,
  getBranchInspectionDefaults,
  type BranchInspectionForm,
} from "@/app/(dashboard)/submissions/[id]/entries/branch-inspection";
import { AccessPointType, BranchTapObligationLevel, ResultCode } from "@/lib/enum-metadata";

function validForm(): BranchInspectionForm {
  return {
    ...getBranchInspectionDefaults(),
    address: { propertyId: 42 },
    fromType: AccessPointType.F,
    fromId: "",
    toType: AccessPointType.M,
    toId: "",
    resultCode: ResultCode.success,
    distance: 30,
  };
}

function pathsOf(result: ReturnType<typeof branchInspectionFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("branchInspectionFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = branchInspectionFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "branchInspection",
      notes: null,
      branchInspection: {
        propertyId: 42,
        lateralId: "L1",
        branchId: "B1",
        distance: 30,
        resultCode: ResultCode.success,
        fromType: AccessPointType.F,
        toType: AccessPointType.M,
        depthFrom: null,
        depthTo: null,
        permissionRequired: false,
        branches: [],
      },
    });
  });

  it("coerces optional depth UiNumbers — number stays, '' → null", () => {
    const r = branchInspectionFormSchema.parse({ ...validForm(), depthFrom: 12, depthTo: "" });
    expect(r.branchInspection.depthFrom).toBe(12);
    expect(r.branchInspection.depthTo).toBeNull();
  });

  it("flags a missing result on the resultCode field", () => {
    const r = branchInspectionFormSchema.safeParse({ ...validForm(), resultCode: null });
    expect(pathsOf(r)).toContain("resultCode");
    if (!r.success) {
      expect(r.error.issues.find((i) => i.path.join(".") === "resultCode")?.message).toBe(
        "Result is required",
      );
    }
  });

  it("flags a missing from access point WITHOUT crashing the AP-pair refinement", () => {
    const r = branchInspectionFormSchema.safeParse({ ...validForm(), fromType: null });
    expect(pathsOf(r)).toContain("fromType");
  });

  it("flags an empty distance on the distance field", () => {
    const r = branchInspectionFormSchema.safeParse({ ...validForm(), distance: "" });
    expect(pathsOf(r)).toContain("distance");
  });

  it("flags a missing address on the address field", () => {
    const r = branchInspectionFormSchema.safeParse({
      ...validForm(),
      address: { propertyId: null },
    });
    expect(pathsOf(r)).toContain("address");
  });

  it("flags an empty lateral id on the lateralId field", () => {
    const r = branchInspectionFormSchema.safeParse({ ...validForm(), lateralId: "" });
    expect(pathsOf(r)).toContain("lateralId");
  });

  it("flags an empty branch id on the branchId field", () => {
    const r = branchInspectionFormSchema.safeParse({ ...validForm(), branchId: "" });
    expect(pathsOf(r)).toContain("branchId");
  });

  it("requires an instance id for a numbered AP type (refineAccessPointPair)", () => {
    const r = branchInspectionFormSchema.safeParse({
      ...validForm(),
      fromType: AccessPointType.CO,
      fromId: "",
    });
    expect(pathsOf(r)).toContain("fromId");
  });

  it("requires notes when result is questionable (refineResultNotes)", () => {
    const r = branchInspectionFormSchema.safeParse({
      ...validForm(),
      resultCode: ResultCode.questionable,
      notes: null,
    });
    expect(pathsOf(r)).toContain("notes");
  });

  it("flags an empty branch location at branches.0.location", () => {
    const r = branchInspectionFormSchema.safeParse({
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
