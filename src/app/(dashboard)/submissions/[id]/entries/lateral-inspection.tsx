"use client";

/**
 * Lateral inspection entry kind module — owns the form-state type,
 * defaults, serializer, edit-mode initializer, and Fields component
 * for the lateral inspection entry. Includes the branch-taps sub-list.
 * Imported by entry-form.tsx's dispatch switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Lateral inspection" (field
 *     visibility, defaults, required rules)
 */

import { useState } from "react";
import { z } from "zod";
import { Maximize2 } from "lucide-react";
import { useController, useFormContext, useWatch } from "react-hook-form";
import { HouseNumberDisplay } from "../house-number-display";
import { AccessPointInput } from "@/components/ui/access-point-input";
import { IdInput } from "@/components/ui/id-input";
import { LATERAL_ACCESS_POINT_TYPES } from "@/lib/access-points/access-points";
import {
  AccessPointType,
  BranchTapObligationLevel,
  Direction,
  PipeSystem,
  ResultCode,
} from "@/lib/enum-metadata";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import type { LateralInspectionInput } from "@/lib/submissions/entries/lateral-inspection";
import { useProjectPropertyCache } from "@/lib/properties/project-property-cache";
import {
  buildingFieldSchema,
  refineAccessPointPair,
  refineResultNotes,
} from "@/lib/submissions/entries/refinements";
import {
  AddressBlock,
  AdditionalDepthInfo,
  BranchTapList,
  ContinuationToggle,
  DirectionPicker,
  InspectionModePicker,
  NotesField,
  PermissionToggle,
  ResultCodePicker,
  TextField,
  enumRequired,
  filterBySystem,
  mergeSiblings,
  propertyToAddress,
  uiAddressRequired,
  uiNumberOptional,
  uiNumberRequired,
  useApSuggestions,
  useLateralBranchSuggestions,
} from "./shared";
import type { SiblingAccessPointId } from "../submission-helpers";

/** One branch tap discovered during the inspection — operator-facing
 *  shape in, wire `BranchTapInput` out. */
const branchTapFormSchema = z
  .object({
    address: uiAddressRequired(),
    building: buildingFieldSchema,
    branchId: z.string().min(1, "Branch ID is required"),
    location: uiNumberRequired("Branch location"),
    branchObligationLevel: z.nativeEnum(BranchTapObligationLevel),
  })
  .transform((b) => ({
    propertyId: b.address,
    building: b.building,
    branchId: b.branchId,
    location: b.location,
    branchObligationLevel: b.branchObligationLevel,
  }));

/** SINGLE SOURCE for the lateral-inspection form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation (per-field errors). The
 *  `.transform` replaces the old hand-written serializer; the shared
 *  refinements are reused from the wire layer so `fromId`/`toId`/`notes`
 *  surface the same rules inline. */
export const lateralInspectionFormSchema = z
  .object({
    kind: z.literal("lateralInspection"),
    address: uiAddressRequired(),
    building: buildingFieldSchema,
    lateralId: z.string().min(1, "Lateral ID is required"),
    pipeSystem: z.literal(PipeSystem.sewer),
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
    permissionRequired: z.boolean(),
    notes: z.string().nullable(),
    branches: z.array(branchTapFormSchema),
  })
  .superRefine((val, ctx) => {
    refineAccessPointPair(val, ctx);
    refineResultNotes(val.notes, val.resultCode, ctx);
  })
  .transform(
    (
      val,
    ): {
      kind: "lateralInspection";
      notes: string | null;
      lateralInspection: LateralInspectionInput;
    } => ({
      kind: "lateralInspection",
      notes: val.notes,
      lateralInspection: {
        propertyId: val.address,
        building: val.building,
        lateralId: val.lateralId,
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
        permissionRequired: val.permissionRequired,
        branches: val.branches,
      },
    }),
  );

export type LateralInspectionForm = z.input<typeof lateralInspectionFormSchema>;
export type LateralInspectionPayload = z.output<typeof lateralInspectionFormSchema>;

export function getLateralInspectionDefaults(): LateralInspectionForm {
  return {
    kind: "lateralInspection",
    address: { propertyId: null },
    building: null,
    lateralId: "L1",
    pipeSystem: PipeSystem.sewer,
    fromType: AccessPointType.M,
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
    permissionRequired: false,
    notes: null,
    branches: [],
  };
}

export function lateralInspectionToFormInitial(
  entry: LoadedEntryByKind<"lateralInspection">,
): LateralInspectionForm {
  return {
    kind: "lateralInspection",
    address: propertyToAddress(entry.property),
    building: entry.building,
    lateralId: entry.lateralId,
    // Pinned: lateral/branch kinds are sewer-only (rows are migrated;
    // the schema rejects anything else anyway).
    pipeSystem: PipeSystem.sewer,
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
    permissionRequired: entry.permissionRequired,
    notes: entry.entry.notes,
    branches: entry.entry.branchTaps.map((t) => ({
      address: propertyToAddress(t.property),
      building: t.building,
      branchId: t.branchId,
      location: t.location,
      branchObligationLevel: t.branchObligationLevel,
    })),
  };
}

export function LateralInspectionFields({
  siblingAccessPointIds,
  projectId,
  projectLocation,
}: {
  siblingAccessPointIds: SiblingAccessPointId[];
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
}) {
  const { control } = useFormContext<LateralInspectionForm>();
  const [showHouseNumber, setShowHouseNumber] = useState(false);

  // Every field is registered through RHF. Multi-field composites
  // (address+building, from/to type+id, depth from/to) and the branch-tap
  // array each take a `useController` so writes flow through RHF; the
  // single read-only `pipeSystem` is observed via `useWatch`.
  const visualOnly = useController({ control, name: "visualOnly" });
  const address = useController({ control, name: "address" });
  const building = useController({ control, name: "building" });
  const permissionRequired = useController({ control, name: "permissionRequired" });
  const lateralId = useController({ control, name: "lateralId" });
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
  const pipeSystem = useWatch({ control, name: "pipeSystem" });

  const scopedTypes = filterBySystem(LATERAL_ACCESS_POINT_TYPES, pipeSystem);

  const fromApi = useApSuggestions({
    projectId,
    type: fromType.field.value,
    pipeSystem,
    address: address.field.value,
    enabled: true,
  });
  const toApi = useApSuggestions({
    projectId,
    type: toType.field.value,
    pipeSystem,
    address: address.field.value,
    enabled: true,
  });
  // Lateral inspection is address-scoped — siblings only merge when
  // they share the same Property.
  const scope: number | null = address.field.value.propertyId;
  // Display-only address for the "Show #" video-ID affordance, from the
  // project-property cache (form state is propertyId-only).
  const addressProperty = useProjectPropertyCache().byId(scope);
  const addressHouseNumber = addressProperty?.houseNumber;
  const fromSuggestions = fromType.field.value
    ? mergeSiblings({
        apiSuggestions: fromApi,
        siblings: siblingAccessPointIds,
        type: fromType.field.value,
        pipeSystem,
        scopePropertyId: scope,
      })
    : [];
  const toSuggestions = toType.field.value
    ? mergeSiblings({
        apiSuggestions: toApi,
        siblings: siblingAccessPointIds,
        type: toType.field.value,
        pipeSystem,
        scopePropertyId: scope,
      })
    : [];
  const { lateralIds } = useLateralBranchSuggestions({
    projectId,
    pipeSystem,
    address: address.field.value,
    enabled: true,
  });

  const resultRequiresNotes =
    resultCode.field.value === ResultCode.questionable ||
    resultCode.field.value === ResultCode.unsuccessful;

  return (
    <>
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">Mode</label>
        <InspectionModePicker value={visualOnly.field.value} onChange={visualOnly.field.onChange} />
      </div>
      <AddressBlock
        address={address.field.value}
        building={building.field.value}
        onChange={(next) => {
          address.field.onChange(next.address);
          building.field.onChange(next.building);
        }}
        projectId={projectId}
        projectLocation={projectLocation}
        error={address.fieldState.error?.message}
      />
      <div className="flex items-center gap-2">
        <PermissionToggle
          value={permissionRequired.field.value}
          onChange={permissionRequired.field.onChange}
        />
        {addressHouseNumber && (
          <button
            type="button"
            onClick={() => setShowHouseNumber(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-[#1e3a5f] bg-blue-50 rounded-md hover:bg-blue-100 transition-colors w-fit ml-auto"
          >
            <Maximize2 className="h-3.5 w-3.5" />
            Show #{addressHouseNumber}
          </button>
        )}
      </div>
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
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Direction <span className="text-red-500">*</span>
        </label>
        <DirectionPicker value={direction.field.value} onChange={direction.field.onChange} />
      </div>
      <ContinuationToggle
        value={isContinuation.field.value}
        onChange={isContinuation.field.onChange}
      />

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
      <BranchTapList
        maxDistance={typeof distance.field.value === "number" ? distance.field.value : null}
        parentAddress={address.field.value}
        parentBuilding={building.field.value}
        projectId={projectId}
        projectLocation={projectLocation}
      />

      {/* Full-screen house number for video identification. */}
      <HouseNumberDisplay
        open={showHouseNumber}
        onClose={() => setShowHouseNumber(false)}
        houseNumber={addressProperty?.houseNumber ?? ""}
        streetName={addressProperty?.streetName || undefined}
        lateralId={lateralId.field.value || undefined}
      />
    </>
  );
}
