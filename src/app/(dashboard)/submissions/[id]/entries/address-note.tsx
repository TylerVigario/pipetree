"use client";

/**
 * Address note entry kind module — owns the form-state type,
 * defaults, serializer, edit-mode initializer, and Fields component
 * for the address-scoped note entry. Free-form text bound to an
 * address. Imported by entry-form.tsx's dispatch switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Address note" (field visibility,
 *     defaults, required rules)
 */

import { z } from "zod";
import { useController, useFormContext } from "react-hook-form";
import type { AddressNoteInput } from "@/lib/submissions/entries/address-note";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import { AddressBlock, propertyToAddress, uiAddressRequired } from "./shared";

/** SINGLE SOURCE for the address-note form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation (per-field errors). The
 *  `.transform` replaces the old hand-written serializer. No cross-field
 *  refinement — the address and the note text are independently required
 *  (mirroring the wire `min(1)` rule), so the errors land on their own
 *  paths. */
export const addressNoteFormSchema = z
  .object({
    kind: z.literal("addressNote"),
    address: uiAddressRequired(),
    text: z.string().min(1, "Note is required"),
    notes: z.string().nullable(),
  })
  .transform(
    (
      val,
    ): {
      kind: "addressNote";
      notes: string | null;
      addressNote: AddressNoteInput;
    } => ({
      kind: "addressNote",
      notes: val.notes,
      addressNote: {
        propertyId: val.address,
        text: val.text,
      },
    }),
  );

export type AddressNoteForm = z.input<typeof addressNoteFormSchema>;
export type AddressNotePayload = z.output<typeof addressNoteFormSchema>;

export function getAddressNoteDefaults(): AddressNoteForm {
  return { kind: "addressNote", address: { propertyId: null }, text: "", notes: null };
}

export function addressNoteToFormInitial(entry: LoadedEntryByKind<"addressNote">): AddressNoteForm {
  return {
    kind: "addressNote",
    address: propertyToAddress(entry.property),
    text: entry.text,
    notes: entry.entry.notes,
  };
}

export function AddressNoteFields({
  projectId,
  projectLocation,
}: {
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
}) {
  const { control, register, formState } = useFormContext<AddressNoteForm>();
  const address = useController({ control, name: "address" });
  return (
    <>
      <AddressBlock
        address={address.field.value}
        building={null}
        onChange={(next) => address.field.onChange(next.address)}
        projectId={projectId}
        projectLocation={projectLocation}
        error={address.fieldState.error?.message}
      />
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Note <span className="text-red-500">*</span>
        </label>
        <textarea
          {...register("text")}
          required
          rows={3}
          className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
        />
        {formState.errors.text?.message && (
          <p className="mt-1 text-xs text-red-600">{formState.errors.text.message}</p>
        )}
      </div>
    </>
  );
}
