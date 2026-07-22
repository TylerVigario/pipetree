/**
 * Proves the zod-as-SSOT pattern on the branch-cleanout-request form
 * schema: `z.input` is the operator form state, the `.transform` is the
 * form→wire serializer (replacing the old hand-written one), and the
 * field schemas raise per-field errors at the paths zodResolver needs.
 * Mirrors the lateral-inspection schema template.
 */

import { describe, expect, it } from "vitest";
import {
  getBranchCleanoutRequestDefaults,
  branchCleanoutRequestFormSchema,
  type BranchCleanoutRequestForm,
} from "@/app/(dashboard)/submissions/[id]/entries/branch-cleanout-request";
import { SurfaceType } from "@/lib/enum-metadata";

function validForm(): BranchCleanoutRequestForm {
  return {
    ...getBranchCleanoutRequestDefaults(),
    address: { propertyId: 42 },
    lateralId: "L3",
    branchId: "B2",
    lateralDepth: 48,
    surfaceType: SurfaceType.concrete,
    reason: "Branch blockage, needs cleanout",
  };
}

function pathsOf(result: ReturnType<typeof branchCleanoutRequestFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("branchCleanoutRequestFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = branchCleanoutRequestFormSchema.parse(validForm());
    expect(result).toEqual({
      kind: "branchCleanoutRequest",
      notes: null,
      branchCleanoutRequest: {
        propertyId: 42,
        lateralId: "L3",
        branchId: "B2",
        lateralDepth: 48,
        surfaceType: SurfaceType.concrete,
        reason: "Branch blockage, needs cleanout",
      },
    });
  });

  it("flags a missing address on the address field", () => {
    const r = branchCleanoutRequestFormSchema.safeParse({
      ...validForm(),
      address: { propertyId: null },
    });
    expect(pathsOf(r)).toContain("address");
  });

  it("flags an empty lateral id on the lateralId field", () => {
    const r = branchCleanoutRequestFormSchema.safeParse({ ...validForm(), lateralId: "" });
    expect(pathsOf(r)).toContain("lateralId");
  });

  it("flags an empty branch id on the branchId field", () => {
    const r = branchCleanoutRequestFormSchema.safeParse({ ...validForm(), branchId: "" });
    expect(pathsOf(r)).toContain("branchId");
  });

  it("flags an empty depth on the lateralDepth field", () => {
    const r = branchCleanoutRequestFormSchema.safeParse({ ...validForm(), lateralDepth: "" });
    expect(pathsOf(r)).toContain("lateralDepth");
    if (!r.success) {
      expect(r.error.issues.find((i) => i.path.join(".") === "lateralDepth")?.message).toBe(
        "Depth is required",
      );
    }
  });

  it("flags an empty reason on the reason field", () => {
    const r = branchCleanoutRequestFormSchema.safeParse({ ...validForm(), reason: "" });
    expect(pathsOf(r)).toContain("reason");
  });
});
