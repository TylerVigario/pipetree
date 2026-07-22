/**
 * Proves the zod-as-SSOT pattern on the lateral-jetting form schema:
 * `z.input` is the operator form state, the `.transform` is the form→wire
 * serializer (replacing the old hand-written one), and `refineResultNotes`
 * raises the notes error at the form field path zodResolver needs.
 */

import { describe, expect, it } from "vitest";
import {
  getLateralJettingDefaults,
  lateralJettingFormSchema,
  type LateralJettingForm,
} from "@/app/(dashboard)/submissions/[id]/entries/lateral-jetting";
import { ResultCode } from "@/lib/enum-metadata";

function validForm(): LateralJettingForm {
  return {
    ...getLateralJettingDefaults(),
    address: { propertyId: 42 },
    passes: 3,
    resultCode: ResultCode.success,
  };
}

function pathsOf(result: ReturnType<typeof lateralJettingFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("lateralJettingFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = lateralJettingFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "lateralJetting",
      notes: null,
      lateralJetting: {
        propertyId: 42,
        lateralId: "L1",
        passes: 3,
        plugUsed: false,
        resultCode: ResultCode.success,
        pressurePsi: null,
        flowGpm: null,
        nozzleHead: null,
      },
    });
  });

  it("coerces optional psi/gpm UiNumbers — number stays, '' → null", () => {
    const r = lateralJettingFormSchema.parse({ ...validForm(), pressurePsi: 1800, flowGpm: "" });
    expect(r.lateralJetting.pressurePsi).toBe(1800);
    expect(r.lateralJetting.flowGpm).toBeNull();
  });

  it("flags a missing address on the address field", () => {
    const r = lateralJettingFormSchema.safeParse({ ...validForm(), address: { propertyId: null } });
    expect(pathsOf(r)).toContain("address");
  });

  it("flags an empty lateral id on the lateralId field", () => {
    const r = lateralJettingFormSchema.safeParse({ ...validForm(), lateralId: "" });
    expect(pathsOf(r)).toContain("lateralId");
  });

  it("flags an empty passes on the passes field", () => {
    const r = lateralJettingFormSchema.safeParse({ ...validForm(), passes: "" });
    expect(pathsOf(r)).toContain("passes");
  });

  it("requires notes when result is unsuccessful (refineResultNotes)", () => {
    const r = lateralJettingFormSchema.safeParse({
      ...validForm(),
      resultCode: ResultCode.unsuccessful,
      notes: null,
    });
    expect(pathsOf(r)).toContain("notes");
  });
});
