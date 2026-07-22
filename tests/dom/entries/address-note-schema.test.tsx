/**
 * Address-note form schema as zod-as-SSOT (mirrors the
 * lateral-inspection-schema template): `z.input` is the operator form
 * state and the `.transform` is the form→wire serializer (replacing the
 * old hand-written one). The address and the note text are independently
 * required, so the errors land on their own paths — no refinement.
 */

import { describe, expect, it } from "vitest";
import {
  addressNoteFormSchema,
  getAddressNoteDefaults,
  type AddressNoteForm,
} from "@/app/(dashboard)/submissions/[id]/entries/address-note";

function validForm(): AddressNoteForm {
  return {
    ...getAddressNoteDefaults(),
    address: { propertyId: 42 },
    text: "gate code 4821",
  };
}

function pathsOf(result: ReturnType<typeof addressNoteFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("addressNoteFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = addressNoteFormSchema.parse(validForm());
    expect(result).toMatchObject({
      kind: "addressNote",
      notes: null,
      addressNote: {
        propertyId: 42,
        text: "gate code 4821",
      },
    });
  });

  it("flags a missing address on the address field", () => {
    const r = addressNoteFormSchema.safeParse({ ...validForm(), address: { propertyId: null } });
    expect(pathsOf(r)).toContain("address");
  });

  it("flags an empty note on the text field", () => {
    const r = addressNoteFormSchema.safeParse({ ...validForm(), text: "" });
    expect(pathsOf(r)).toContain("text");
  });
});
