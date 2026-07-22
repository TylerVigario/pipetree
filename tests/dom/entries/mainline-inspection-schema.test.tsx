/**
 * Proves the zod-as-SSOT pattern on the mainline-inspection form schema:
 * `z.input` is the operator form state, the `.transform` is the form→wire
 * serializer (replacing the old hand-written one), and the reused
 * refinements raise per-field errors at the form field paths zodResolver
 * needs. Mirrors the lateral-inspection schema test (the template).
 */

import { describe, expect, it } from "vitest";
import {
  getMainlineInspectionDefaults,
  mainlineInspectionFormSchema,
  type MainlineInspectionForm,
} from "@/app/(dashboard)/submissions/[id]/entries/mainline-inspection";
import { AccessPointType, ResultCode, TapObligationLevel } from "@/lib/enum-metadata";

function validForm(): MainlineInspectionForm {
  return {
    ...getMainlineInspectionDefaults(),
    fromType: AccessPointType.M,
    fromId: "",
    toType: AccessPointType.M,
    toId: "",
    resultCode: ResultCode.success,
    distance: 100,
  };
}

function pathsOf(result: ReturnType<typeof mainlineInspectionFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("mainlineInspectionFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = mainlineInspectionFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "mainlineInspection",
      notes: null,
      mainlineInspection: {
        distance: 100,
        resultCode: ResultCode.success,
        fromType: AccessPointType.M,
        toType: AccessPointType.M,
        depthFrom: null,
        depthTo: null,
        taps: [],
      },
    });
  });

  it("coerces optional depth UiNumbers — number stays, '' → null", () => {
    const r = mainlineInspectionFormSchema.parse({ ...validForm(), depthFrom: 12, depthTo: "" });
    expect(r.mainlineInspection.depthFrom).toBe(12);
    expect(r.mainlineInspection.depthTo).toBeNull();
  });

  it("flags a missing result on the resultCode field", () => {
    const r = mainlineInspectionFormSchema.safeParse({ ...validForm(), resultCode: null });
    expect(pathsOf(r)).toContain("resultCode");
    if (!r.success) {
      expect(r.error.issues.find((i) => i.path.join(".") === "resultCode")?.message).toBe(
        "Result is required",
      );
    }
  });

  it("flags a missing from access point WITHOUT crashing the AP-pair refinement", () => {
    const r = mainlineInspectionFormSchema.safeParse({ ...validForm(), fromType: null });
    expect(pathsOf(r)).toContain("fromType");
  });

  it("flags an empty distance on the distance field", () => {
    const r = mainlineInspectionFormSchema.safeParse({ ...validForm(), distance: "" });
    expect(pathsOf(r)).toContain("distance");
  });

  it("requires an instance id for a numbered AP type (refineAccessPointPair)", () => {
    const r = mainlineInspectionFormSchema.safeParse({
      ...validForm(),
      fromType: AccessPointType.CO,
      fromId: "",
    });
    expect(pathsOf(r)).toContain("fromId");
  });

  it("requires notes when result is questionable (refineResultNotes)", () => {
    const r = mainlineInspectionFormSchema.safeParse({
      ...validForm(),
      resultCode: ResultCode.questionable,
      notes: null,
    });
    expect(pathsOf(r)).toContain("notes");
  });

  it("flags an empty tap location at taps.0.location", () => {
    const r = mainlineInspectionFormSchema.safeParse({
      ...validForm(),
      taps: [
        {
          address: { propertyId: 7 },
          building: null,
          lateralId: "L1",
          location: "",
          obligationLevel: TapObligationLevel.full,
        },
      ],
    });
    expect(pathsOf(r)).toContain("taps.0.location");
  });

  it("transforms tap rows to the wire tap shape (address → propertyId)", () => {
    const r = mainlineInspectionFormSchema.parse({
      ...validForm(),
      taps: [
        {
          address: { propertyId: 7 },
          building: null,
          lateralId: "L2",
          location: 25,
          obligationLevel: TapObligationLevel.full,
        },
      ],
    });
    expect(r.mainlineInspection.taps[0]).toEqual({
      propertyId: 7,
      building: null,
      lateralId: "L2",
      location: 25,
      obligationLevel: TapObligationLevel.full,
    });
  });
});
