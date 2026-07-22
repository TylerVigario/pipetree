"use client";

/**
 * Note entry kind module — owns the form-state type, defaults,
 * serializer, edit-mode initializer, and Fields component for the
 * free-form note entry. Minimal fields. Imported by entry-form.tsx's
 * dispatch switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Note" (field visibility, defaults,
 *     required rules)
 */

import { z } from "zod";
import { useFormContext } from "react-hook-form";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import type { NoteInput } from "@/lib/submissions/entries/note";

/** SINGLE SOURCE for the note form: `z.input` is the operator-facing
 *  form state, `z.output` is the saved wire payload, and the schema
 *  itself is the zodResolver validation (per-field errors). The
 *  `.transform` replaces the old hand-written serializer. */
export const noteFormSchema = z
  .object({
    kind: z.literal("note"),
    text: z.string().min(1, "Note is required"),
    notes: z.string().nullable(),
  })
  .transform((val): { kind: "note"; notes: string | null; note: NoteInput } => ({
    kind: "note",
    notes: val.notes,
    note: { text: val.text },
  }));

export type NoteForm = z.input<typeof noteFormSchema>;
export type NotePayload = z.output<typeof noteFormSchema>;

export function getNoteDefaults(): NoteForm {
  return { kind: "note", text: "", notes: null };
}

export function noteToFormInitial(entry: LoadedEntryByKind<"note">): NoteForm {
  return { kind: "note", text: entry.text, notes: entry.entry.notes };
}

export function NoteFields() {
  const { register, formState } = useFormContext<NoteForm>();
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">
        Note <span className="text-red-500">*</span>
      </label>
      <textarea
        {...register("text")}
        required
        placeholder="Free-form note..."
        rows={3}
        className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
      />
      {formState.errors.text && (
        <p className="mt-1 text-xs text-red-600">{formState.errors.text.message}</p>
      )}
    </div>
  );
}
