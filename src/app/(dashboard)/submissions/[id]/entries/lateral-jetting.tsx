"use client";

/**
 * Lateral jetting resolution entry kind module — owns the form-state
 * type, defaults, serializer, edit-mode initializer, and Fields
 * component for the lateral jetting entry. Records the outcome of
 * completed jetting work tied to a lateral jetting request. Imported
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
import type { LateralJettingInput } from "@/lib/submissions/entries/lateral-jetting";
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

/** SINGLE SOURCE for the lateral-jetting form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation. The `.transform`
 *  replaces the old hand-written serializer; `refineResultNotes` is reused
 *  from the wire layer so the `notes` rule surfaces inline. */
export const lateralJettingFormSchema = z
  .object({
    kind: z.literal("lateralJetting"),
    address: uiAddressRequired(),
    lateralId: z.string().min(1, "Lateral ID is required"),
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
      kind: "lateralJetting";
      notes: string | null;
      lateralJetting: LateralJettingInput;
    } => ({
      kind: "lateralJetting",
      notes: val.notes,
      lateralJetting: {
        propertyId: val.address,
        lateralId: val.lateralId,
        passes: val.passes,
        plugUsed: val.plugUsed,
        resultCode: val.resultCode,
        pressurePsi: val.pressurePsi,
        flowGpm: val.flowGpm,
        nozzleHead: val.nozzleHead,
      },
    }),
  );

export type LateralJettingForm = z.input<typeof lateralJettingFormSchema>;
export type LateralJettingPayload = z.output<typeof lateralJettingFormSchema>;

export function getLateralJettingDefaults(): LateralJettingForm {
  return {
    kind: "lateralJetting",
    address: { propertyId: null },
    lateralId: "L1",
    passes: "",
    plugUsed: false,
    resultCode: ResultCode.success,
    pressurePsi: "",
    flowGpm: "",
    nozzleHead: null,
    notes: null,
  };
}

export function lateralJettingToFormInitial(
  entry: LoadedEntryByKind<"lateralJetting">,
): LateralJettingForm {
  return {
    kind: "lateralJetting",
    address: propertyToAddress(entry.property),
    lateralId: entry.lateralId,
    passes: entry.passes,
    plugUsed: entry.plugUsed,
    resultCode: entry.resultCode,
    pressurePsi: entry.pressurePsi ?? "",
    flowGpm: entry.flowGpm ?? "",
    nozzleHead: entry.nozzleHead,
    notes: entry.entry.notes,
  };
}

export function LateralJettingFields({
  projectId,
  projectLocation,
}: {
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
}) {
  const { control } = useFormContext<LateralJettingForm>();

  const address = useController({ control, name: "address" });
  const lateralId = useController({ control, name: "lateralId" });
  const passes = useController({ control, name: "passes" });
  const resultCode = useController({ control, name: "resultCode" });
  const plugUsed = useController({ control, name: "plugUsed" });
  const pressurePsi = useController({ control, name: "pressurePsi" });
  const flowGpm = useController({ control, name: "flowGpm" });
  const nozzleHead = useController({ control, name: "nozzleHead" });
  const notes = useController({ control, name: "notes" });

  const { lateralIds } = useLateralBranchSuggestions({
    projectId,
    address: address.field.value,
    enabled: true,
  });
  // Non-"Clean" result → require a note (the reason), like a non-pass
  // inspection. "Needs more" = effort given, couldn't complete; the
  // follow-up needs to know what's left.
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
