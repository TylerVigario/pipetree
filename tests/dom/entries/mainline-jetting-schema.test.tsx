/**
 * Proves the zod-as-SSOT pattern on the mainline-jetting form schema:
 * `z.input` is the operator form state, the `.transform` is the form→wire
 * serializer (replacing the old hand-written one), and the reused
 * refinements (`refineAccessPointPair`, `refineResultNotes`) raise
 * per-field errors at the form field paths zodResolver needs.
 */

import { describe, expect, it } from "vitest";
import {
  getMainlineJettingDefaults,
  mainlineJettingFormSchema,
  type MainlineJettingForm,
} from "@/app/(dashboard)/submissions/[id]/entries/mainline-jetting";
import { AccessPointType, PipeSystem, ResultCode } from "@/lib/enum-metadata";

function validForm(): MainlineJettingForm {
  return {
    ...getMainlineJettingDefaults(),
    fromType: AccessPointType.M,
    fromId: "",
    toType: AccessPointType.M,
    toId: "",
    passes: 2,
    resultCode: ResultCode.success,
  };
}

function pathsOf(result: ReturnType<typeof mainlineJettingFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("mainlineJettingFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = mainlineJettingFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "mainlineJetting",
      notes: null,
      mainlineJetting: {
        pipeSystem: PipeSystem.sewer,
        fromType: AccessPointType.M,
        toType: AccessPointType.M,
        passes: 2,
        plugUsed: false,
        resultCode: ResultCode.success,
        pressurePsi: null,
        flowGpm: null,
        nozzleHead: null,
      },
    });
  });

  it("coerces optional psi/gpm UiNumbers — number stays, '' → null", () => {
    const r = mainlineJettingFormSchema.parse({ ...validForm(), pressurePsi: 2000, flowGpm: "" });
    expect(r.mainlineJetting.pressurePsi).toBe(2000);
    expect(r.mainlineJetting.flowGpm).toBeNull();
  });

  it("flags a missing from access point on the fromType field", () => {
    const r = mainlineJettingFormSchema.safeParse({ ...validForm(), fromType: null });
    expect(pathsOf(r)).toContain("fromType");
    if (!r.success) {
      expect(r.error.issues.find((i) => i.path.join(".") === "fromType")?.message).toBe(
        "From access point is required",
      );
    }
  });

  it("flags a missing to access point on the toType field", () => {
    const r = mainlineJettingFormSchema.safeParse({ ...validForm(), toType: null });
    expect(pathsOf(r)).toContain("toType");
  });

  it("flags an empty passes on the passes field", () => {
    const r = mainlineJettingFormSchema.safeParse({ ...validForm(), passes: "" });
    expect(pathsOf(r)).toContain("passes");
  });

  it("requires an instance id for a numbered AP type (refineAccessPointPair)", () => {
    const r = mainlineJettingFormSchema.safeParse({
      ...validForm(),
      fromType: AccessPointType.CO,
      fromId: "",
    });
    expect(pathsOf(r)).toContain("fromId");
  });

  it("requires notes when result is questionable (refineResultNotes)", () => {
    const r = mainlineJettingFormSchema.safeParse({
      ...validForm(),
      resultCode: ResultCode.questionable,
      notes: null,
    });
    expect(pathsOf(r)).toContain("notes");
  });
});
