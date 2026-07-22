/**
 * Point-to-point enforcement on lateral & branch jetting requests.
 *
 * Lateral/branch jetting requests now carry the same from→to access-point
 * pair an inspection does, validated by the shared `refineAccessPointPair`.
 * These assert the create schemas actually WIRE that refine (a regression
 * dropping `.superRefine` wouldn't be caught by the mainline JR's own
 * coverage) and that the whole-line defaults parse clean.
 */

import { describe, expect, it } from "vitest";
import { AccessPointType, PipeSystem } from "@/lib/enum-metadata";
import { lateralJettingRequestCreateSchema } from "@/lib/submissions/entries/lateral-jetting-request";
import { branchJettingRequestCreateSchema } from "@/lib/submissions/entries/branch-jetting-request";

const lateralBody = {
  propertyId: 1,
  lateralId: "L1",
  pipeSystem: PipeSystem.sewer,
  fromType: AccessPointType.M,
  fromId: "",
  toType: AccessPointType.F,
  toId: "",
  reason: "roots",
};

const branchBody = {
  propertyId: 1,
  lateralId: "L1",
  branchId: "B1",
  pipeSystem: PipeSystem.sewer,
  fromType: AccessPointType.B,
  fromId: "B1",
  toType: AccessPointType.F,
  toId: "",
  reason: "roots",
};

describe("lateral jetting request — point-to-point enforcement", () => {
  it("accepts the whole-line run M→F (neither endpoint requires an id)", () => {
    const r = lateralJettingRequestCreateSchema.safeParse({
      notes: null,
      lateralJettingRequest: lateralBody,
    });
    expect(r.success).toBe(true);
  });

  it("rejects a requires-id From type (CO) with a blank id", () => {
    const r = lateralJettingRequestCreateSchema.safeParse({
      notes: null,
      lateralJettingRequest: { ...lateralBody, fromType: AccessPointType.CO, fromId: "" },
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.some((i) => i.path.includes("fromId"))).toBe(true);
  });

  it("rejects a missing from/to pair entirely", () => {
    const r = lateralJettingRequestCreateSchema.safeParse({
      notes: null,
      lateralJettingRequest: { propertyId: 1, lateralId: "L1", reason: "roots" },
    });
    expect(r.success).toBe(false);
  });
});

describe("branch jetting request — point-to-point enforcement", () => {
  it("accepts the whole-branch run B→F with a tap id", () => {
    const r = branchJettingRequestCreateSchema.safeParse({
      notes: null,
      branchJettingRequest: branchBody,
    });
    expect(r.success).toBe(true);
  });

  it("rejects B→F with a blank tap id (B requires an id)", () => {
    const r = branchJettingRequestCreateSchema.safeParse({
      notes: null,
      branchJettingRequest: { ...branchBody, fromId: "" },
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.some((i) => i.path.includes("fromId"))).toBe(true);
  });
});
