/**
 * Proves the zod-as-SSOT pattern on the lateral-cleanout-install form
 * schema: `z.input` is the operator form state, the `.transform` is the
 * form→wire serializer (replacing the old hand-written one). The install
 * entry carries no result code, so there is no cross-field refinement —
 * only the per-field required gates (address, lateralId, installLocation,
 * materials) and the optional `depth` UiNumber coercion. Mirrors
 * lateral-inspection-schema.test.tsx.
 */

import { describe, expect, it } from "vitest";
import {
  getLateralCleanoutInstallDefaults,
  lateralCleanoutInstallFormSchema,
  type LateralCleanoutInstallForm,
} from "@/app/(dashboard)/submissions/[id]/entries/lateral-cleanout-install";

function validForm(): LateralCleanoutInstallForm {
  return {
    ...getLateralCleanoutInstallDefaults(),
    address: { propertyId: 42 },
    installLocation: "Front yard",
    materials: "3' 4\" Sch-40 PVC",
  };
}

function pathsOf(result: ReturnType<typeof lateralCleanoutInstallFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("lateralCleanoutInstallFormSchema", () => {
  it("transforms a valid form into the wire payload — empty depth → null", () => {
    const result = lateralCleanoutInstallFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "lateralCleanoutInstall",
      notes: null,
      lateralCleanoutInstall: {
        propertyId: 42,
        lateralId: "L1",
        installLocation: "Front yard",
        depth: null,
        materials: "3' 4\" Sch-40 PVC",
      },
    });
  });

  it("coerces the optional depth UiNumber — number stays", () => {
    const r = lateralCleanoutInstallFormSchema.parse({ ...validForm(), depth: 18 });
    expect(r.lateralCleanoutInstall.depth).toBe(18);
  });

  it("flags a missing address on the address field", () => {
    const r = lateralCleanoutInstallFormSchema.safeParse({
      ...validForm(),
      address: { propertyId: null },
    });
    expect(pathsOf(r)).toContain("address");
  });

  it("flags an empty install location on the installLocation field", () => {
    const r = lateralCleanoutInstallFormSchema.safeParse({ ...validForm(), installLocation: "" });
    expect(pathsOf(r)).toContain("installLocation");
  });

  it("flags empty materials on the materials field", () => {
    const r = lateralCleanoutInstallFormSchema.safeParse({ ...validForm(), materials: "" });
    expect(pathsOf(r)).toContain("materials");
  });
});
