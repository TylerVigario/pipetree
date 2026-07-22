/**
 * Proves the zod-as-SSOT pattern on the branch-jetting form schema:
 * `z.input` is the operator form state, the `.transform` is the form→wire
 * serializer (replacing the old hand-written one), and `refineResultNotes`
 * raises the notes error at the form field path zodResolver needs.
 */

import { describe, expect, it } from "vitest";
import {
  getBranchJettingDefaults,
  branchJettingFormSchema,
  type BranchJettingForm,
} from "@/app/(dashboard)/submissions/[id]/entries/branch-jetting";
import { ResultCode } from "@/lib/enum-metadata";

function validForm(): BranchJettingForm {
  return {
    ...getBranchJettingDefaults(),
    address: { propertyId: 42 },
    passes: 1,
    resultCode: ResultCode.success,
  };
}

function pathsOf(result: ReturnType<typeof branchJettingFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("branchJettingFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = branchJettingFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "branchJetting",
      notes: null,
      branchJetting: {
        propertyId: 42,
        lateralId: "L1",
        branchId: "B1",
        passes: 1,
        plugUsed: false,
        resultCode: ResultCode.success,
        pressurePsi: null,
        flowGpm: null,
        nozzleHead: null,
      },
    });
  });

  it("coerces optional psi/gpm UiNumbers — number stays, '' → null", () => {
    const r = branchJettingFormSchema.parse({ ...validForm(), pressurePsi: 1500, flowGpm: "" });
    expect(r.branchJetting.pressurePsi).toBe(1500);
    expect(r.branchJetting.flowGpm).toBeNull();
  });

  it("flags a missing address on the address field", () => {
    const r = branchJettingFormSchema.safeParse({ ...validForm(), address: { propertyId: null } });
    expect(pathsOf(r)).toContain("address");
  });

  it("flags an empty lateral id on the lateralId field", () => {
    const r = branchJettingFormSchema.safeParse({ ...validForm(), lateralId: "" });
    expect(pathsOf(r)).toContain("lateralId");
  });

  it("flags an empty branch id on the branchId field", () => {
    const r = branchJettingFormSchema.safeParse({ ...validForm(), branchId: "" });
    expect(pathsOf(r)).toContain("branchId");
  });

  it("flags an empty passes on the passes field", () => {
    const r = branchJettingFormSchema.safeParse({ ...validForm(), passes: "" });
    expect(pathsOf(r)).toContain("passes");
  });

  it("requires notes when result is questionable (refineResultNotes)", () => {
    const r = branchJettingFormSchema.safeParse({
      ...validForm(),
      resultCode: ResultCode.questionable,
      notes: null,
    });
    expect(pathsOf(r)).toContain("notes");
  });
});
