"use client";

/**
 * Mainline jetting resolution entry kind module — owns the form-state
 * type, defaults, serializer, edit-mode initializer, and Fields
 * component for the mainline jetting entry. Records the outcome of
 * completed jetting work tied to a mainline jetting request. Imported
 * by entry-form.tsx's dispatch switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Mainline jetting resolution" (field
 *     visibility, defaults, required rules)
 */

import { z } from "zod";
import { useController, useFormContext } from "react-hook-form";
import { AccessPointInput } from "@/components/ui/access-point-input";
import { MAINLINE_ACCESS_POINT_TYPES } from "@/lib/access-points/access-points";

import { AccessPointType, NozzleHead, PipeSystem, ResultCode } from "@/lib/enum-metadata";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import type { MainlineJettingInput } from "@/lib/submissions/entries/mainline-jetting";
import { refineAccessPointPair, refineResultNotes } from "@/lib/submissions/entries/refinements";
import {
  JettingFlagsRow,
  JettingParamsRow,
  JettingResultSelect,
  NotesField,
  SystemPicker,
  TextField,
  enumRequired,
  filterBySystem,
  mergeSiblings,
  uiNumberOptional,
  uiNumberRequired,
  useApSuggestions,
} from "./shared";
import type { SiblingAccessPointId } from "../submission-helpers";

/** SINGLE SOURCE for the mainline-jetting form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation. The `.transform`
 *  replaces the old hand-written serializer; the shared refinements are
 *  reused from the wire layer so `fromId`/`toId`/`notes` surface the same
 *  rules inline. */
export const mainlineJettingFormSchema = z
  .object({
    kind: z.literal("mainlineJetting"),
    pipeSystem: z.nativeEnum(PipeSystem),
    fromType: enumRequired(AccessPointType, "From access point is required"),
    fromId: z.string(),
    toType: enumRequired(AccessPointType, "To access point is required"),
    toId: z.string(),
    passes: uiNumberRequired("Passes"),
    plugUsed: z.boolean(),
    resultCode: z.nativeEnum(ResultCode),
    pressurePsi: uiNumberOptional(),
    flowGpm: uiNumberOptional(),
    nozzleHead: z.nativeEnum(NozzleHead).nullable(),
    notes: z.string().nullable(),
  })
  .superRefine((val, ctx) => {
    refineAccessPointPair(val, ctx);
    refineResultNotes(val.notes, val.resultCode, ctx);
  })
  .transform(
    (
      val,
    ): {
      kind: "mainlineJetting";
      notes: string | null;
      mainlineJetting: MainlineJettingInput;
    } => ({
      kind: "mainlineJetting",
      notes: val.notes,
      mainlineJetting: {
        pipeSystem: val.pipeSystem,
        fromType: val.fromType,
        fromId: val.fromId,
        toType: val.toType,
        toId: val.toId,
        passes: val.passes,
        plugUsed: val.plugUsed,
        resultCode: val.resultCode,
        pressurePsi: val.pressurePsi,
        flowGpm: val.flowGpm,
        nozzleHead: val.nozzleHead,
      },
    }),
  );

export type MainlineJettingForm = z.input<typeof mainlineJettingFormSchema>;
export type MainlineJettingPayload = z.output<typeof mainlineJettingFormSchema>;

export function getMainlineJettingDefaults(): MainlineJettingForm {
  return {
    kind: "mainlineJetting",
    pipeSystem: PipeSystem.sewer,
    fromType: null,
    fromId: "",
    toType: null,
    toId: "",
    passes: "",
    plugUsed: false,
    resultCode: ResultCode.success,
    pressurePsi: "",
    flowGpm: "",
    nozzleHead: null,
    notes: null,
  };
}

export function mainlineJettingToFormInitial(
  entry: LoadedEntryByKind<"mainlineJetting">,
): MainlineJettingForm {
  return {
    kind: "mainlineJetting",
    pipeSystem: entry.pipeSystem,
    fromType: entry.fromType,
    fromId: entry.fromId,
    toType: entry.toType,
    toId: entry.toId,
    passes: entry.passes,
    plugUsed: entry.plugUsed,
    resultCode: entry.resultCode,
    pressurePsi: entry.pressurePsi ?? "",
    flowGpm: entry.flowGpm ?? "",
    nozzleHead: entry.nozzleHead,
    notes: entry.entry.notes,
  };
}

export function MainlineJettingFields({
  siblingAccessPointIds,
  projectId,
}: {
  siblingAccessPointIds: SiblingAccessPointId[];
  projectId: number;
}) {
  const { control } = useFormContext<MainlineJettingForm>();

  // The writable SystemPicker drives `pipeSystem`, so it's a controller (not
  // a watch); every other field flows through RHF the same way.
  const pipeSystem = useController({ control, name: "pipeSystem" });
  const fromType = useController({ control, name: "fromType" });
  const fromId = useController({ control, name: "fromId" });
  const toType = useController({ control, name: "toType" });
  const toId = useController({ control, name: "toId" });
  const passes = useController({ control, name: "passes" });
  const resultCode = useController({ control, name: "resultCode" });
  const plugUsed = useController({ control, name: "plugUsed" });
  const pressurePsi = useController({ control, name: "pressurePsi" });
  const flowGpm = useController({ control, name: "flowGpm" });
  const nozzleHead = useController({ control, name: "nozzleHead" });
  const notes = useController({ control, name: "notes" });

  const scopedTypes = filterBySystem(MAINLINE_ACCESS_POINT_TYPES, pipeSystem.field.value);
  // Mainline-shaped form — project-scoped, no Property association.
  const scope: number | null = null;
  const fromApi = useApSuggestions({
    projectId,
    type: fromType.field.value,
    pipeSystem: pipeSystem.field.value,
    enabled: true,
  });
  const toApi = useApSuggestions({
    projectId,
    type: toType.field.value,
    pipeSystem: pipeSystem.field.value,
    enabled: true,
  });
  const fromSuggestions = fromType.field.value
    ? mergeSiblings({
        apiSuggestions: fromApi,
        siblings: siblingAccessPointIds,
        type: fromType.field.value,
        pipeSystem: pipeSystem.field.value,
        scopePropertyId: scope,
      })
    : [];
  const toSuggestions = toType.field.value
    ? mergeSiblings({
        apiSuggestions: toApi,
        siblings: siblingAccessPointIds,
        type: toType.field.value,
        pipeSystem: pipeSystem.field.value,
        scopePropertyId: scope,
      })
    : [];
  // A non-"Clean" result means the operator must say why in the notes —
  // like a non-pass inspection. "Needs more" especially: effort given,
  // couldn't complete, reason recorded so the follow-up knows what's left.
  const resultRequiresNotes =
    resultCode.field.value === ResultCode.questionable ||
    resultCode.field.value === ResultCode.unsuccessful;
  return (
    <>
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          System <span className="text-red-500">*</span>
        </label>
        <SystemPicker value={pipeSystem.field.value} onChange={pipeSystem.field.onChange} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <AccessPointInput
          label="From"
          types={scopedTypes}
          type={fromType.field.value}
          id={fromId.field.value}
          onChange={(next) => {
            fromType.field.onChange(next.type);
            fromId.field.onChange(next.id);
          }}
          required
          suggestions={fromSuggestions}
          error={fromType.fieldState.error?.message ?? fromId.fieldState.error?.message}
        />
        <AccessPointInput
          label="To"
          types={scopedTypes}
          type={toType.field.value}
          id={toId.field.value}
          onChange={(next) => {
            toType.field.onChange(next.type);
            toId.field.onChange(next.id);
          }}
          required
          suggestions={toSuggestions}
          error={toType.fieldState.error?.message ?? toId.fieldState.error?.message}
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
      <div className="grid grid-cols-2 gap-3 items-end">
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
