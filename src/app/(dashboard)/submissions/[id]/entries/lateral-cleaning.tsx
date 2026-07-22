"use client";

/**
 * Lateral cleaning entry kind module — owns the form-state type,
 * defaults, serializer, edit-mode initializer, and Fields component
 * for the lateral cleaning entry. Records the outcome of completed
 * cleaning work. Imported by entry-form.tsx's dispatch switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Lateral / Branch cleaning" (field
 *     visibility, defaults, required rules)
 */

import { z } from "zod";
import { useController, useFormContext } from "react-hook-form";
import { IdInput } from "@/components/ui/id-input";
import { CleaningMethod, ResultCode } from "@/lib/enum-metadata";
import type { LateralCleaningInput } from "@/lib/submissions/entries/lateral-cleaning";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import { refineResultNotes } from "@/lib/submissions/entries/refinements";
import {
  AddressBlock,
  CleaningMethodSelect,
  JettingResultSelect,
  NotesField,
  propertyToAddress,
  uiAddressRequired,
  useLateralBranchSuggestions,
} from "./shared";

/** SINGLE SOURCE for the lateral-cleaning form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation. The `.transform`
 *  replaces the old hand-written serializer; the shared `refineResultNotes`
 *  is reused from the wire layer so the non-pass `notes` rule surfaces
 *  inline. */
export const lateralCleaningFormSchema = z
  .object({
    kind: z.literal("lateralCleaning"),
    address: uiAddressRequired(),
    lateralId: z.string().min(1, "Lateral ID is required"),
    cleaningMethod: z.nativeEnum(CleaningMethod),
    resultCode: z.nativeEnum(ResultCode),
    notes: z.string().nullable(),
  })
  .superRefine((val, ctx) => {
    refineResultNotes(val.notes, val.resultCode, ctx);
  })
  .transform(
    (
      val,
    ): {
      kind: "lateralCleaning";
      notes: string | null;
      lateralCleaning: LateralCleaningInput;
    } => ({
      kind: "lateralCleaning",
      notes: val.notes,
      lateralCleaning: {
        propertyId: val.address,
        lateralId: val.lateralId,
        cleaningMethod: val.cleaningMethod,
        resultCode: val.resultCode,
      },
    }),
  );

export type LateralCleaningForm = z.input<typeof lateralCleaningFormSchema>;
export type LateralCleaningPayload = z.output<typeof lateralCleaningFormSchema>;

export function getLateralCleaningDefaults(): LateralCleaningForm {
  return {
    kind: "lateralCleaning",
    address: { propertyId: null },
    lateralId: "L1",
    cleaningMethod: CleaningMethod.bladder,
    resultCode: ResultCode.success,
    notes: null,
  };
}

export function lateralCleaningToFormInitial(
  entry: LoadedEntryByKind<"lateralCleaning">,
): LateralCleaningForm {
  return {
    kind: "lateralCleaning",
    address: propertyToAddress(entry.property),
    lateralId: entry.lateralId,
    cleaningMethod: entry.cleaningMethod,
    resultCode: entry.resultCode,
    notes: entry.entry.notes,
  };
}

export function LateralCleaningFields({
  projectId,
  projectLocation,
}: {
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
}) {
  const { control } = useFormContext<LateralCleaningForm>();

  const address = useController({ control, name: "address" });
  const lateralId = useController({ control, name: "lateralId" });
  const cleaningMethod = useController({ control, name: "cleaningMethod" });
  const resultCode = useController({ control, name: "resultCode" });
  const notes = useController({ control, name: "notes" });

  const { lateralIds } = useLateralBranchSuggestions({
    projectId,
    address: address.field.value,
    enabled: true,
  });
  // Non-"Clean" result → require a note (the reason), like a non-pass
  // inspection. "Needs more" = effort given, couldn't complete.
  const resultRequiresNotes =
    resultCode.field.value === ResultCode.questionable ||
    resultCode.field.value === ResultCode.unsuccessful;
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
      <IdInput
        label="Lateral"
        value={lateralId.field.value}
        onChange={lateralId.field.onChange}
        required
        placeholder="L1"
        suggestions={lateralIds}
        error={lateralId.fieldState.error?.message}
      />
      <div className="grid grid-cols-2 gap-3">
        <CleaningMethodSelect
          value={cleaningMethod.field.value}
          onChange={cleaningMethod.field.onChange}
          error={cleaningMethod.fieldState.error?.message}
        />
        <JettingResultSelect
          value={resultCode.field.value}
          onChange={resultCode.field.onChange}
          error={resultCode.fieldState.error?.message}
        />
      </div>
      <NotesField
        value={notes.field.value}
        onChange={notes.field.onChange}
        required={resultRequiresNotes}
        error={notes.fieldState.error?.message}
      />
    </>
  );
}
