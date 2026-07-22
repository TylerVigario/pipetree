/**
 * Proves the zod-as-SSOT pattern on the branch-cleanout-install form
 * schema: `z.input` is the operator form state, the `.transform` is the
 * form→wire serializer (replacing the old hand-written one). The install
 * entry carries no result code, so there is no cross-field refinement —
 * only the per-field required gates (address, lateralId, branchId,
 * installLocation, materials) and the optional `depth` UiNumber coercion.
 * Mirrors lateral-inspection-schema.test.tsx.
 */

import { describe, expect, it } from "vitest";
import {
  getBranchCleanoutInstallDefaults,
  branchCleanoutInstallFormSchema,
  type BranchCleanoutInstallForm,
} from "@/app/(dashboard)/submissions/[id]/entries/branch-cleanout-install";

function validForm(): BranchCleanoutInstallForm {
  return {
    ...getBranchCleanoutInstallDefaults(),
    address: { propertyId: 42 },
    installLocation: "Front yard",
    materials: "3' 4\" Sch-40 PVC",
  };
}

function pathsOf(result: ReturnType<typeof branchCleanoutInstallFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("branchCleanoutInstallFormSchema", () => {
  it("transforms a valid form into the wire payload — empty depth → null", () => {
    const result = branchCleanoutInstallFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "branchCleanoutInstall",
      notes: null,
      branchCleanoutInstall: {
        propertyId: 42,
        lateralId: "L1",
        branchId: "B1",
        installLocation: "Front yard",
        depth: null,
        materials: "3' 4\" Sch-40 PVC",
      },
    });
  });

  it("coerces the optional depth UiNumber — number stays", () => {
    const r = branchCleanoutInstallFormSchema.parse({ ...validForm(), depth: 18 });
    expect(r.branchCleanoutInstall.depth).toBe(18);
  });

  it("flags a missing address on the address field", () => {
    const r = branchCleanoutInstallFormSchema.safeParse({
      ...validForm(),
      address: { propertyId: null },
    });
    expect(pathsOf(r)).toContain("address");
  });

  it("flags an empty lateral id on the lateralId field", () => {
    const r = branchCleanoutInstallFormSchema.safeParse({ ...validForm(), lateralId: "" });
    expect(pathsOf(r)).toContain("lateralId");
  });

  it("flags an empty branch id on the branchId field", () => {
    const r = branchCleanoutInstallFormSchema.safeParse({ ...validForm(), branchId: "" });
    expect(pathsOf(r)).toContain("branchId");
  });

  it("flags an empty install location on the installLocation field", () => {
    const r = branchCleanoutInstallFormSchema.safeParse({ ...validForm(), installLocation: "" });
    expect(pathsOf(r)).toContain("installLocation");
  });

  it("flags empty materials on the materials field", () => {
    const r = branchCleanoutInstallFormSchema.safeParse({ ...validForm(), materials: "" });
    expect(pathsOf(r)).toContain("materials");
  });
});
