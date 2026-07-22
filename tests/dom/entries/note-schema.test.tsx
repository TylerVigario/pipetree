/**
 * Proves the zod-as-SSOT pattern on the note form schema: `z.input` is
 * the operator form state, the `.transform` is the form→wire serializer
 * (replacing the old hand-written one), and the field schema raises a
 * per-field error at the path zodResolver needs. Mirrors the
 * lateral-inspection schema template.
 */

import { describe, expect, it } from "vitest";
import {
  getNoteDefaults,
  noteFormSchema,
  type NoteForm,
} from "@/app/(dashboard)/submissions/[id]/entries/note";

function validForm(): NoteForm {
  return { ...getNoteDefaults(), text: "Crew note: hydrant flushed" };
}

function pathsOf(result: ReturnType<typeof noteFormSchema.safeParse>): string[] {
  return result.success ? [] : result.error.issues.map((i) => i.path.join("."));
}

describe("noteFormSchema", () => {
  it("transforms a valid form into the wire payload", () => {
    const result = noteFormSchema.parse(validForm());
    expect(result).toEqual({
      kind: "note",
      notes: null,
      note: { text: "Crew note: hydrant flushed" },
    });
  });

  it("carries the top-level notes through unchanged", () => {
    const result = noteFormSchema.parse({ ...validForm(), notes: "context" });
    expect(result.notes).toBe("context");
  });

  it("flags an empty text on the text field", () => {
    const r = noteFormSchema.safeParse({ ...validForm(), text: "" });
    expect(pathsOf(r)).toContain("text");
    if (!r.success) {
      expect(r.error.issues.find((i) => i.path.join(".") === "text")?.message).toBe(
        "Note is required",
      );
    }
  });
});
