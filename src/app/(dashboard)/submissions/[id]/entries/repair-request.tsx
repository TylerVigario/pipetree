"use client";

/**
 * Repair request entry kind module — owns the form-state type,
 * defaults, serializer, edit-mode initializer, and Fields component
 * for the repair request entry. Collects what needs to be repaired.
 * Imported by entry-form.tsx's dispatch switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Repair request" (field visibility,
 *     defaults, required rules)
 */

import { z } from "zod";
import { useController, useFormContext } from "react-hook-form";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import type { RepairRequestInput } from "@/lib/submissions/entries/repair-request";
import { NotesField, TextField } from "./shared";

/** SINGLE SOURCE for the repair-request form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation (per-field errors). The
 *  `.transform` replaces the old hand-written serializer. No cross-field
 *  refinement — both fields are independently required (mirrors the wire
 *  `min(1)` rules), so the errors land directly on their own paths. */
export const repairRequestFormSchema = z
  .object({
    kind: z.literal("repairRequest"),
    equipmentAffected: z.string().min(1, "Equipment affected is required"),
    description: z.string().min(1, "Description is required"),
    notes: z.string().nullable(),
  })
  .transform(
    (
      val,
    ): {
      kind: "repairRequest";
      notes: string | null;
      repairRequest: RepairRequestInput;
    } => ({
      kind: "repairRequest",
      notes: val.notes,
      repairRequest: {
        equipmentAffected: val.equipmentAffected,
        description: val.description,
      },
    }),
  );

export type RepairRequestForm = z.input<typeof repairRequestFormSchema>;
export type RepairRequestPayload = z.output<typeof repairRequestFormSchema>;

export function getRepairRequestDefaults(): RepairRequestForm {
  return { kind: "repairRequest", equipmentAffected: "", description: "", notes: null };
}

export function repairRequestToFormInitial(
  entry: LoadedEntryByKind<"repairRequest">,
): RepairRequestForm {
  return {
    kind: "repairRequest",
    equipmentAffected: entry.equipmentAffected,
    description: entry.description,
    notes: entry.entry.notes,
  };
}

export function RepairRequestFields() {
  const { control, register, formState } = useFormContext<RepairRequestForm>();
  const equipmentAffected = useController({ control, name: "equipmentAffected" });
  const notes = useController({ control, name: "notes" });
  return (
    <>
      <TextField
        label="Equipment Affected"
        value={equipmentAffected.field.value}
        onChange={equipmentAffected.field.onChange}
        required
        placeholder="Aries launcher"
        error={equipmentAffected.fieldState.error?.message}
      />
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Description <span className="text-red-500">*</span>
        </label>
        <textarea
          {...register("description")}
          required
          placeholder="ML cable acting up - intermittent signal"
          rows={2}
          className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
        />
        {formState.errors.description?.message && (
          <p className="mt-1 text-xs text-red-600">{formState.errors.description.message}</p>
        )}
      </div>
      <NotesField
        value={notes.field.value}
        onChange={notes.field.onChange}
        error={notes.fieldState.error?.message}
      />
    </>
  );
}
