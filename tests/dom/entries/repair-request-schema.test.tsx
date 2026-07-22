/**
 * Repair-request form schema as zod-as-SSOT (mirrors the
 * lateral-inspection-schema template): `z.input` is the operator form
 * state and the `.transform` is the form→wire serializer (replacing the
 * old hand-written one). Both fields are independently required, so the
 * `min(1)` errors land directly on their own paths — no refinement.
 */

import { describe, expect, it } from "vitest";
import {
  getRepairRequestDefaults,
  repairRequestFormSchema,
  type RepairRequestForm,
} from "@/app/(dashboard)/submissions/[id]/entries/repair-request";

function validForm(): RepairRequestForm {
  return {
    ...getRepairRequestDefaults(),
    equipmentAffected: "Aries launcher",
    description: "ML cable acting up - intermittent signal",
  };
}

function pathsOf(result: ReturnType<typeof repairRequestFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("repairRequestFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = repairRequestFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "repairRequest",
      notes: null,
      repairRequest: {
        equipmentAffected: "Aries launcher",
        description: "ML cable acting up - intermittent signal",
      },
    });
  });

  it("flags an empty equipment-affected on the equipmentAffected field", () => {
    const r = repairRequestFormSchema.safeParse({ ...validForm(), equipmentAffected: "" });
    expect(pathsOf(r)).toContain("equipmentAffected");
  });

  it("flags an empty description on the description field", () => {
    const r = repairRequestFormSchema.safeParse({ ...validForm(), description: "" });
    expect(pathsOf(r)).toContain("description");
  });
});
