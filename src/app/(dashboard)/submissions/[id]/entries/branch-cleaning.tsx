"use client";

/**
 * Branch cleaning entry kind module — owns the form-state type,
 * defaults, serializer, edit-mode initializer, and Fields component
 * for the branch cleaning entry. Records the outcome of completed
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
import type { BranchCleaningInput } from "@/lib/submissions/entries/branch-cleaning";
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

/** SINGLE SOURCE for the branch-cleaning form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation. The `.transform`
 *  replaces the old hand-written serializer; the shared `refineResultNotes`
 *  is reused from the wire layer so the non-pass `notes` rule surfaces
 *  inline. */
export const branchCleaningFormSchema = z
  .object({
    kind: z.literal("branchCleaning"),
    address: uiAddressRequired(),
    lateralId: z.string().min(1, "Lateral ID is required"),
    branchId: z.string().min(1, "Branch ID is required"),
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
      kind: "branchCleaning";
      notes: string | null;
      branchCleaning: BranchCleaningInput;
    } => ({
      kind: "branchCleaning",
      notes: val.notes,
      branchCleaning: {
        propertyId: val.address,
        lateralId: val.lateralId,
        branchId: val.branchId,
        cleaningMethod: val.cleaningMethod,
        resultCode: val.resultCode,
      },
    }),
  );

export type BranchCleaningForm = z.input<typeof branchCleaningFormSchema>;
export type BranchCleaningPayload = z.output<typeof branchCleaningFormSchema>;

export function getBranchCleaningDefaults(): BranchCleaningForm {
  return {
    kind: "branchCleaning",
    address: { propertyId: null },
    lateralId: "L1",
    branchId: "B1",
    cleaningMethod: CleaningMethod.bladder,
    resultCode: ResultCode.success,
    notes: null,
  };
}

export function branchCleaningToFormInitial(
  entry: LoadedEntryByKind<"branchCleaning">,
): BranchCleaningForm {
  return {
    kind: "branchCleaning",
    address: propertyToAddress(entry.property),
    lateralId: entry.lateralId,
    branchId: entry.branchId,
    cleaningMethod: entry.cleaningMethod,
    resultCode: entry.resultCode,
    notes: entry.entry.notes,
  };
}

export function BranchCleaningFields({
  projectId,
  projectLocation,
}: {
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
}) {
  const { control } = useFormContext<BranchCleaningForm>();

  const address = useController({ control, name: "address" });
  const lateralId = useController({ control, name: "lateralId" });
  const branchId = useController({ control, name: "branchId" });
  const cleaningMethod = useController({ control, name: "cleaningMethod" });
  const resultCode = useController({ control, name: "resultCode" });
  const notes = useController({ control, name: "notes" });

  const { lateralIds, branchIds } = useLateralBranchSuggestions({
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
      <div className="grid grid-cols-2 gap-3">
        <IdInput
          label="Lateral"
          value={lateralId.field.value}
          onChange={lateralId.field.onChange}
          required
          placeholder="L1"
          suggestions={lateralIds}
          error={lateralId.fieldState.error?.message}
        />
        <IdInput
          label="Branch"
          value={branchId.field.value}
          onChange={branchId.field.onChange}
          required
          placeholder="B1"
          suggestions={branchIds}
          error={branchId.fieldState.error?.message}
        />
      </div>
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
