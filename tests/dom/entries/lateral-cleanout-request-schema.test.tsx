/**
 * Proves the zod-as-SSOT pattern on the lateral-cleanout-request form
 * schema: `z.input` is the operator form state, the `.transform` is the
 * form→wire serializer (replacing the old hand-written one), and the
 * field schemas raise per-field errors at the paths zodResolver needs.
 * Mirrors the lateral-inspection schema template.
 */

import { describe, expect, it } from "vitest";
import {
  getLateralCleanoutRequestDefaults,
  lateralCleanoutRequestFormSchema,
  type LateralCleanoutRequestForm,
} from "@/app/(dashboard)/submissions/[id]/entries/lateral-cleanout-request";
import { SurfaceType } from "@/lib/enum-metadata";

function validForm(): LateralCleanoutRequestForm {
  return {
    ...getLateralCleanoutRequestDefaults(),
    address: { propertyId: 42 },
    lateralId: "L3",
    lateralDepth: 36,
    surfaceType: SurfaceType.asphalt,
    reason: "No access, lateral inspection needed",
  };
}

function pathsOf(result: ReturnType<typeof lateralCleanoutRequestFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("lateralCleanoutRequestFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = lateralCleanoutRequestFormSchema.parse(validForm());
    expect(result).toEqual({
      kind: "lateralCleanoutRequest",
      notes: null,
      lateralCleanoutRequest: {
        propertyId: 42,
        lateralId: "L3",
        lateralDepth: 36,
        surfaceType: SurfaceType.asphalt,
        reason: "No access, lateral inspection needed",
      },
    });
  });

  it("flags a missing address on the address field", () => {
    const r = lateralCleanoutRequestFormSchema.safeParse({
      ...validForm(),
      address: { propertyId: null },
    });
    expect(pathsOf(r)).toContain("address");
  });

  it("flags an empty lateral id on the lateralId field", () => {
    const r = lateralCleanoutRequestFormSchema.safeParse({ ...validForm(), lateralId: "" });
    expect(pathsOf(r)).toContain("lateralId");
  });

  it("flags an empty depth on the lateralDepth field", () => {
    const r = lateralCleanoutRequestFormSchema.safeParse({ ...validForm(), lateralDepth: "" });
    expect(pathsOf(r)).toContain("lateralDepth");
    if (!r.success) {
      expect(r.error.issues.find((i) => i.path.join(".") === "lateralDepth")?.message).toBe(
        "Depth is required",
      );
    }
  });

  it("flags an empty reason on the reason field", () => {
    const r = lateralCleanoutRequestFormSchema.safeParse({ ...validForm(), reason: "" });
    expect(pathsOf(r)).toContain("reason");
  });
});
