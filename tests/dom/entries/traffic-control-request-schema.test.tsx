/**
 * Traffic-control-request form schema as zod-as-SSOT (mirrors the
 * lateral-inspection-schema template): `z.input` is the operator form
 * state, the `.transform` is the form→wire serializer (replacing the old
 * hand-written one), and the reused `refineSingleAccessPoint` raises the
 * `accessId` error at the form field path zodResolver needs.
 */

import { describe, expect, it } from "vitest";
import {
  getTrafficControlRequestDefaults,
  trafficControlRequestFormSchema,
  type TrafficControlRequestForm,
} from "@/app/(dashboard)/submissions/[id]/entries/traffic-control-request";
import { AccessPointType, PipeSystem } from "@/lib/enum-metadata";

function validForm(): TrafficControlRequestForm {
  return {
    ...getTrafficControlRequestDefaults(),
    accessType: AccessPointType.M,
    accessId: "",
    reason: "Lane closure needed for setup",
  };
}

function pathsOf(result: ReturnType<typeof trafficControlRequestFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("trafficControlRequestFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = trafficControlRequestFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "trafficControlRequest",
      notes: null,
      trafficControlRequest: {
        pipeSystem: PipeSystem.sewer,
        accessType: AccessPointType.M,
        accessId: "",
        reason: "Lane closure needed for setup",
      },
    });
  });

  it("flags a missing access point on the accessType field", () => {
    const r = trafficControlRequestFormSchema.safeParse({ ...validForm(), accessType: null });
    expect(pathsOf(r)).toContain("accessType");
    if (!r.success) {
      expect(r.error.issues.find((i) => i.path.join(".") === "accessType")?.message).toBe(
        "Access point is required",
      );
    }
  });

  it("flags an empty reason on the reason field", () => {
    const r = trafficControlRequestFormSchema.safeParse({ ...validForm(), reason: "" });
    expect(pathsOf(r)).toContain("reason");
  });

  it("requires an instance id for a numbered AP type (refineSingleAccessPoint)", () => {
    const r = trafficControlRequestFormSchema.safeParse({
      ...validForm(),
      accessType: AccessPointType.CO,
      accessId: "",
    });
    expect(pathsOf(r)).toContain("accessId");
  });
});
