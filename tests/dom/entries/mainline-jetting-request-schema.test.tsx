/**
 * Proves the zod-as-SSOT pattern on the mainline-jetting-request form
 * schema: `z.input` is the operator form state, the `.transform` is the
 * form→wire serializer (replacing the old hand-written one), and the reused
 * `refineAccessPointPair` raises per-field errors at the form field paths
 * zodResolver needs. Mirrors lateral-inspection-schema.test.tsx; jetting
 * requests carry no resultCode, so there is no notes refinement to assert.
 */

import { describe, expect, it } from "vitest";
import {
  getMainlineJettingRequestDefaults,
  mainlineJettingRequestFormSchema,
  type MainlineJettingRequestForm,
} from "@/app/(dashboard)/submissions/[id]/entries/mainline-jetting-request";
import { AccessPointType, PipeSystem } from "@/lib/enum-metadata";

function validForm(): MainlineJettingRequestForm {
  return {
    ...getMainlineJettingRequestDefaults(),
    fromType: AccessPointType.M,
    fromId: "",
    toType: AccessPointType.M,
    toId: "",
    reason: "Blockage at 120ft, debris",
  };
}

function pathsOf(result: ReturnType<typeof mainlineJettingRequestFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("mainlineJettingRequestFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = mainlineJettingRequestFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "mainlineJettingRequest",
      notes: null,
      mainlineJettingRequest: {
        pipeSystem: PipeSystem.sewer,
        fromType: AccessPointType.M,
        fromId: "",
        toType: AccessPointType.M,
        toId: "",
        reason: "Blockage at 120ft, debris",
        dewatering: false,
        plugRequired: false,
      },
    });
  });

  it("flags a missing from access point WITHOUT crashing the AP-pair refinement", () => {
    const r = mainlineJettingRequestFormSchema.safeParse({ ...validForm(), fromType: null });
    expect(pathsOf(r)).toContain("fromType");
  });

  it("flags a missing to access point on the toType field", () => {
    const r = mainlineJettingRequestFormSchema.safeParse({ ...validForm(), toType: null });
    expect(pathsOf(r)).toContain("toType");
  });

  it("requires an instance id for a numbered AP type (refineAccessPointPair)", () => {
    const r = mainlineJettingRequestFormSchema.safeParse({
      ...validForm(),
      fromType: AccessPointType.CO,
      fromId: "",
    });
    expect(pathsOf(r)).toContain("fromId");
  });

  it("flags an empty reason on the reason field", () => {
    const r = mainlineJettingRequestFormSchema.safeParse({ ...validForm(), reason: "" });
    expect(pathsOf(r)).toContain("reason");
  });
});
