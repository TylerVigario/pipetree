"use client";

/**
 * Mainline inspection entry kind module — owns the form-state type,
 * defaults, serializer, edit-mode initializer, and Fields component
 * for the mainline inspection entry. Includes the mainline-taps
 * sub-list. Imported by entry-form.tsx's dispatch switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Mainline inspection" (field
 *     visibility, defaults, required rules)
 */

import { z } from "zod";
import { useController, useFormContext } from "react-hook-form";
import { AccessPointInput } from "@/components/ui/access-point-input";
import { MAINLINE_ACCESS_POINT_TYPES } from "@/lib/access-points/access-points";

import {
  AccessPointType,
  Direction,
  PipeSystem,
  ResultCode,
  TapObligationLevel,
} from "@/lib/enum-metadata";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import type { MainlineInspectionInput } from "@/lib/submissions/entries/mainline-inspection";
import {
  buildingFieldSchema,
  refineAccessPointPair,
  refineResultNotes,
} from "@/lib/submissions/entries/refinements";
import {
  AdditionalDepthInfo,
  ContinuationToggle,
  DirectionPicker,
  InspectionModePicker,
  MainlineTapList,
  NotesField,
  ResultCodePicker,
  SystemPicker,
  TextField,
  enumRequired,
  filterBySystem,
  mergeSiblings,
  propertyToAddress,
  uiAddressRequired,
  uiNumberOptional,
  uiNumberRequired,
  useApSuggestions,
} from "./shared";
import type { SiblingAccessPointId } from "../submission-helpers";

/** One mainline tap discovered during the inspection — operator-facing
 *  shape in, wire `MainlineTapInput` out. */
const mainlineTapFormSchema = z
  .object({
    address: uiAddressRequired(),
    building: buildingFieldSchema,
    lateralId: z.string().min(1, "Lateral ID is required"),
    location: uiNumberRequired("Tap location"),
    obligationLevel: z.nativeEnum(TapObligationLevel),
  })
  .transform((t) => ({
    propertyId: t.address,
    building: t.building,
    lateralId: t.lateralId,
    location: t.location,
    obligationLevel: t.obligationLevel,
  }));

/** SINGLE SOURCE for the mainline-inspection form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation (per-field errors). The
 *  `.transform` replaces the old hand-written serializer; the shared
 *  refinements are reused from the wire layer so `fromId`/`toId`/`notes`
 *  surface the same rules inline. */
export const mainlineInspectionFormSchema = z
  .object({
    kind: z.literal("mainlineInspection"),
    pipeSystem: z.nativeEnum(PipeSystem),
    fromType: enumRequired(AccessPointType, "From access point is required"),
    fromId: z.string(),
    toType: enumRequired(AccessPointType, "To access point is required"),
    toId: z.string(),
    direction: z.nativeEnum(Direction),
    isContinuation: z.boolean(),
    distance: uiNumberRequired("Distance"),
    resultCode: enumRequired(ResultCode, "Result is required"),
    depthFrom: uiNumberOptional(),
    depthTo: uiNumberOptional(),
    visualOnly: z.boolean(),
    notes: z.string().nullable(),
    taps: z.array(mainlineTapFormSchema),
  })
  .superRefine((val, ctx) => {
    refineAccessPointPair(val, ctx);
    refineResultNotes(val.notes, val.resultCode, ctx);
  })
  .transform(
    (
      val,
    ): {
      kind: "mainlineInspection";
      notes: string | null;
      mainlineInspection: MainlineInspectionInput;
    } => ({
      kind: "mainlineInspection",
      notes: val.notes,
      mainlineInspection: {
        pipeSystem: val.pipeSystem,
        fromType: val.fromType,
        fromId: val.fromId,
        toType: val.toType,
        toId: val.toId,
        direction: val.direction,
        isContinuation: val.isContinuation,
        distance: val.distance,
        resultCode: val.resultCode,
        depthFrom: val.depthFrom,
        depthTo: val.depthTo,
        visualOnly: val.visualOnly,
        taps: val.taps,
      },
    }),
  );

export type MainlineInspectionForm = z.input<typeof mainlineInspectionFormSchema>;
export type MainlineInspectionPayload = z.output<typeof mainlineInspectionFormSchema>;

export function getMainlineInspectionDefaults(): MainlineInspectionForm {
  return {
    kind: "mainlineInspection",
    pipeSystem: PipeSystem.sewer,
    fromType: null,
    fromId: "",
    toType: null,
    toId: "",
    direction: Direction.upstream,
    isContinuation: false,
    distance: "",
    resultCode: null,
    depthFrom: "",
    depthTo: "",
    visualOnly: false,
    notes: null,
    taps: [],
  };
}

export function mainlineInspectionToFormInitial(
  entry: LoadedEntryByKind<"mainlineInspection">,
): MainlineInspectionForm {
  return {
    kind: "mainlineInspection",
    pipeSystem: entry.pipeSystem,
    fromType: entry.fromType,
    fromId: entry.fromId,
    toType: entry.toType,
    toId: entry.toId,
    direction: entry.direction,
    isContinuation: entry.isContinuation,
    distance: entry.distance,
    resultCode: entry.resultCode,
    depthFrom: entry.depthFrom ?? "",
    depthTo: entry.depthTo ?? "",
    visualOnly: entry.visualOnly,
    notes: entry.entry.notes,
    taps: entry.entry.mainlineTaps.map((t) => ({
      address: propertyToAddress(t.property),
      building: t.building,
      lateralId: t.lateralId,
      location: t.location,
      obligationLevel: t.obligationLevel,
    })),
  };
}

export function MainlineInspectionFields({
  siblingAccessPointIds,
  projectId,
  projectLocation,
}: {
  siblingAccessPointIds: SiblingAccessPointId[];
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
}) {
  const { control } = useFormContext<MainlineInspectionForm>();

  // Every field is registered through RHF. `pipeSystem` has its own picker
  // here (mainline is the only inspection where the operator sets the
  // system), so it's a `useController` like the rest; multi-field composites
  // (from/to type+id, depth from/to) and the tap array each take one too.
  const visualOnly = useController({ control, name: "visualOnly" });
  const pipeSystem = useController({ control, name: "pipeSystem" });
  const fromType = useController({ control, name: "fromType" });
  const fromId = useController({ control, name: "fromId" });
  const toType = useController({ control, name: "toType" });
  const toId = useController({ control, name: "toId" });
  const direction = useController({ control, name: "direction" });
  const isContinuation = useController({ control, name: "isContinuation" });
  const distance = useController({ control, name: "distance" });
  const resultCode = useController({ control, name: "resultCode" });
  const notes = useController({ control, name: "notes" });
  const depthFrom = useController({ control, name: "depthFrom" });
  const depthTo = useController({ control, name: "depthTo" });

  const scopedTypes = filterBySystem(MAINLINE_ACCESS_POINT_TYPES, pipeSystem.field.value);

  // Mainline inspection is project-scoped — no Property association.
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

  const resultRequiresNotes =
    resultCode.field.value === ResultCode.questionable ||
    resultCode.field.value === ResultCode.unsuccessful;

  return (
    <>
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Mode</label>
        <InspectionModePicker value={visualOnly.field.value} onChange={visualOnly.field.onChange} />
      </div>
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
      <ContinuationToggle
        value={isContinuation.field.value}
        onChange={isContinuation.field.onChange}
      />
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Direction <span className="text-red-500">*</span>
        </label>
        <DirectionPicker value={direction.field.value} onChange={direction.field.onChange} />
      </div>

      <TextField
        label="Distance (ft)"
        value={distance.field.value === "" ? "" : String(distance.field.value)}
        onChange={(v) => distance.field.onChange(v === "" ? "" : Number(v))}
        type="number"
        required
        error={distance.fieldState.error?.message}
      />
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Result <span className="text-red-500">*</span>
        </label>
        <ResultCodePicker
          value={resultCode.field.value}
          onChange={resultCode.field.onChange}
          error={resultCode.fieldState.error?.message}
        />
      </div>
      <NotesField
        value={notes.field.value}
        onChange={notes.field.onChange}
        required={resultRequiresNotes}
        placeholder={
          resultCode.field.value === ResultCode.questionable
            ? "Describe areas that need review..."
            : resultCode.field.value === ResultCode.unsuccessful
              ? "Describe the failure..."
              : "Optional notes..."
        }
        error={notes.fieldState.error?.message}
      />
      <AdditionalDepthInfo
        depthFrom={depthFrom.field.value}
        depthTo={depthTo.field.value}
        onChange={(p) => {
          if (p.depthFrom !== undefined) depthFrom.field.onChange(p.depthFrom);
          if (p.depthTo !== undefined) depthTo.field.onChange(p.depthTo);
        }}
      />
      <MainlineTapList
        maxDistance={typeof distance.field.value === "number" ? distance.field.value : null}
        projectId={projectId}
        projectLocation={projectLocation}
      />
    </>
  );
}
