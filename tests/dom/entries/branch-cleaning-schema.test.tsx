/**
 * Proves the zod-as-SSOT pattern on the branch-cleaning form schema:
 * `z.input` is the operator form state, the `.transform` is the form→wire
 * serializer (replacing the old hand-written one), and the reused
 * `refineResultNotes` raises the non-pass notes error at the `notes` field
 * path zodResolver needs. Mirrors lateral-inspection-schema.test.tsx.
 */

import { describe, expect, it } from "vitest";
import {
  getBranchCleaningDefaults,
  branchCleaningFormSchema,
  type BranchCleaningForm,
} from "@/app/(dashboard)/submissions/[id]/entries/branch-cleaning";
import { CleaningMethod, ResultCode } from "@/lib/enum-metadata";

function validForm(): BranchCleaningForm {
  return {
    ...getBranchCleaningDefaults(),
    address: { propertyId: 42 },
  };
}

function pathsOf(result: ReturnType<typeof branchCleaningFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("branchCleaningFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = branchCleaningFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "branchCleaning",
      notes: null,
      branchCleaning: {
        propertyId: 42,
        lateralId: "L1",
        branchId: "B1",
        cleaningMethod: CleaningMethod.bladder,
        resultCode: ResultCode.success,
      },
    });
  });

  it("flags a missing address on the address field", () => {
    const r = branchCleaningFormSchema.safeParse({ ...validForm(), address: { propertyId: null } });
    expect(pathsOf(r)).toContain("address");
  });

  it("flags an empty lateral id on the lateralId field", () => {
    const r = branchCleaningFormSchema.safeParse({ ...validForm(), lateralId: "" });
    expect(pathsOf(r)).toContain("lateralId");
  });

  it("flags an empty branch id on the branchId field", () => {
    const r = branchCleaningFormSchema.safeParse({ ...validForm(), branchId: "" });
    expect(pathsOf(r)).toContain("branchId");
  });

  it("requires notes when result is questionable (refineResultNotes)", () => {
    const r = branchCleaningFormSchema.safeParse({
      ...validForm(),
      resultCode: ResultCode.questionable,
      notes: null,
    });
    expect(pathsOf(r)).toContain("notes");
  });

  it("allows a non-pass result once notes are supplied", () => {
    const r = branchCleaningFormSchema.safeParse({
      ...validForm(),
      resultCode: ResultCode.unsuccessful,
      notes: "Could not complete — heavy roots",
    });
    expect(r.success).toBe(true);
  });
});
