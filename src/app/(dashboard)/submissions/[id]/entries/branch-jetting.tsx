"use client";

/**
 * Branch jetting resolution entry kind module — owns the form-state
 * type, defaults, serializer, edit-mode initializer, and Fields
 * component for the branch jetting entry. Records the outcome of
 * completed jetting work tied to a branch jetting request. Imported
 * by entry-form.tsx's dispatch switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Lateral / Branch jetting resolution"
 *     (field visibility, defaults, required rules)
 */

import { z } from "zod";
import { useController, useFormContext } from "react-hook-form";
import { IdInput } from "@/components/ui/id-input";
import { NozzleHead, ResultCode } from "@/lib/enum-metadata";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import type { BranchJettingInput } from "@/lib/submissions/entries/branch-jetting";
import { refineResultNotes } from "@/lib/submissions/entries/refinements";
import {
  AddressBlock,
  JettingFlagsRow,
  JettingParamsRow,
  JettingResultSelect,
  NotesField,
  TextField,
  propertyToAddress,
  uiAddressRequired,
  uiNumberOptional,
  uiNumberRequired,
  useLateralBranchSuggestions,
} from "./shared";

/** SINGLE SOURCE for the branch-jetting form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation. The `.transform`
 *  replaces the old hand-written serializer; `refineResultNotes` is reused
 *  from the wire layer so the `notes` rule surfaces inline. */
export const branchJettingFormSchema = z
  .object({
    kind: z.literal("branchJetting"),
    address: uiAddressRequired(),
    lateralId: z.string().min(1, "Lateral ID is required"),
    branchId: z.string().min(1, "Branch ID is required"),
    passes: uiNumberRequired("Passes"),
    plugUsed: z.boolean(),
    resultCode: z.nativeEnum(ResultCode),
    pressurePsi: uiNumberOptional(),
    flowGpm: uiNumberOptional(),
    nozzleHead: z.nativeEnum(NozzleHead).nullable(),
    notes: z.string().nullable(),
  })
  .superRefine((val, ctx) => {
    refineResultNotes(val.notes, val.resultCode, ctx);
  })
  .transform(
    (
      val,
    ): {
      kind: "branchJetting";
      notes: string | null;
      branchJetting: BranchJettingInput;
    } => ({
      kind: "branchJetting",
      notes: val.notes,
      branchJetting: {
        propertyId: val.address,
        lateralId: val.lateralId,
        branchId: val.branchId,
        passes: val.passes,
        plugUsed: val.plugUsed,
        resultCode: val.resultCode,
        pressurePsi: val.pressurePsi,
        flowGpm: val.flowGpm,
        nozzleHead: val.nozzleHead,
      },
    }),
  );

export type BranchJettingForm = z.input<typeof branchJettingFormSchema>;
export type BranchJettingPayload = z.output<typeof branchJettingFormSchema>;

export function getBranchJettingDefaults(): BranchJettingForm {
  return {
    kind: "branchJetting",
    address: { propertyId: null },
    lateralId: "L1",
    branchId: "B1",
    passes: "",
    plugUsed: false,
    resultCode: ResultCode.success,
    pressurePsi: "",
    flowGpm: "",
    nozzleHead: null,
    notes: null,
  };
}

export function branchJettingToFormInitial(
  entry: LoadedEntryByKind<"branchJetting">,
): BranchJettingForm {
  return {
    kind: "branchJetting",
    address: propertyToAddress(entry.property),
    lateralId: entry.lateralId,
    branchId: entry.branchId,
    passes: entry.passes,
    plugUsed: entry.plugUsed,
    resultCode: entry.resultCode,
    pressurePsi: entry.pressurePsi ?? "",
    flowGpm: entry.flowGpm ?? "",
    nozzleHead: entry.nozzleHead,
    notes: entry.entry.notes,
  };
}

export function BranchJettingFields({
  projectId,
  projectLocation,
}: {
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
}) {
  const { control } = useFormContext<BranchJettingForm>();

  const address = useController({ control, name: "address" });
  const lateralId = useController({ control, name: "lateralId" });
  const branchId = useController({ control, name: "branchId" });
  const passes = useController({ control, name: "passes" });
  const resultCode = useController({ control, name: "resultCode" });
  const plugUsed = useController({ control, name: "plugUsed" });
  const pressurePsi = useController({ control, name: "pressurePsi" });
  const flowGpm = useController({ control, name: "flowGpm" });
  const nozzleHead = useController({ control, name: "nozzleHead" });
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
      <TextField
        label="Passes"
        value={passes.field.value === "" ? "" : String(passes.field.value)}
        onChange={(v) => passes.field.onChange(v === "" ? "" : Number(v))}
        type="number"
        required
        error={passes.fieldState.error?.message}
      />
      <div className="grid grid-cols-2 gap-3">
        <JettingResultSelect
          value={resultCode.field.value}
          onChange={resultCode.field.onChange}
          error={resultCode.fieldState.error?.message}
        />
      </div>
      <JettingFlagsRow
        plugUsed={plugUsed.field.value}
        onChange={(p) => {
          if (p.plugUsed !== undefined) plugUsed.field.onChange(p.plugUsed);
        }}
      />
      <JettingParamsRow
        pressurePsi={pressurePsi.field.value}
        flowGpm={flowGpm.field.value}
        nozzleHead={nozzleHead.field.value}
        onChange={(p) => {
          if (p.pressurePsi !== undefined) pressurePsi.field.onChange(p.pressurePsi);
          if (p.flowGpm !== undefined) flowGpm.field.onChange(p.flowGpm);
          if (p.nozzleHead !== undefined) nozzleHead.field.onChange(p.nozzleHead);
        }}
      />
      <NotesField
        value={notes.field.value}
        onChange={notes.field.onChange}
        required={resultRequiresNotes}
        error={notes.fieldState.error?.message}
      />
    </>
  );
}
