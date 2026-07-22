"use client";

/**
 * Branch cleanout request entry kind module — owns the form-state
 * type, defaults, serializer, edit-mode initializer, and Fields
 * component for the branch cleanout request entry. Collects what
 * needs to be installed; resolution happens in the sibling
 * branch-cleanout-install kind. Imported by entry-form.tsx's
 * dispatch switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Lateral / Branch cleanout request"
 *     (field visibility, defaults, required rules)
 */

import { z } from "zod";
import { useController, useFormContext } from "react-hook-form";
import { IdInput } from "@/components/ui/id-input";
import { SurfaceType } from "@/lib/enum-metadata";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import type { BranchCleanoutRequestInput } from "@/lib/submissions/entries/branch-cleanout-request";
import {
  AddressBlock,
  NotesField,
  SurfaceTypeSelect,
  TextField,
  propertyToAddress,
  uiAddressRequired,
  uiNumberRequired,
  useLateralBranchSuggestions,
} from "./shared";

/** SINGLE SOURCE for the branch-cleanout-request form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation (per-field errors). The
 *  `.transform` replaces the old hand-written serializer. There are no
 *  from/to access points on a cleanout request, so the AP-pair refinement
 *  doesn't apply; the depth is required (matching the old serializer's
 *  `requireNumber`). */
export const branchCleanoutRequestFormSchema = z
  .object({
    kind: z.literal("branchCleanoutRequest"),
    address: uiAddressRequired(),
    lateralId: z.string().min(1, "Lateral ID is required"),
    branchId: z.string().min(1, "Branch ID is required"),
    lateralDepth: uiNumberRequired("Depth"),
    surfaceType: z.nativeEnum(SurfaceType),
    reason: z.string().min(1, "Reason is required"),
    notes: z.string().nullable(),
  })
  .transform(
    (
      val,
    ): {
      kind: "branchCleanoutRequest";
      notes: string | null;
      branchCleanoutRequest: BranchCleanoutRequestInput;
    } => ({
      kind: "branchCleanoutRequest",
      notes: val.notes,
      branchCleanoutRequest: {
        propertyId: val.address,
        lateralId: val.lateralId,
        branchId: val.branchId,
        lateralDepth: val.lateralDepth,
        surfaceType: val.surfaceType,
        reason: val.reason,
      },
    }),
  );

export type BranchCleanoutRequestForm = z.input<typeof branchCleanoutRequestFormSchema>;
export type BranchCleanoutRequestPayload = z.output<typeof branchCleanoutRequestFormSchema>;

export function getBranchCleanoutRequestDefaults(): BranchCleanoutRequestForm {
  return {
    kind: "branchCleanoutRequest",
    address: { propertyId: null },
    lateralId: "L1",
    branchId: "B1",
    lateralDepth: "",
    surfaceType: SurfaceType.dirt,
    reason: "",
    notes: null,
  };
}

export function branchCleanoutRequestToFormInitial(
  entry: LoadedEntryByKind<"branchCleanoutRequest">,
): BranchCleanoutRequestForm {
  return {
    kind: "branchCleanoutRequest",
    address: propertyToAddress(entry.property),
    lateralId: entry.lateralId,
    branchId: entry.branchId,
    lateralDepth: entry.lateralDepth,
    surfaceType: entry.surfaceType,
    reason: entry.reason,
    notes: entry.entry.notes,
  };
}

export function BranchCleanoutRequestFields({
  projectId,
  projectLocation,
}: {
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
}) {
  const { control } = useFormContext<BranchCleanoutRequestForm>();

  const address = useController({ control, name: "address" });
  const lateralId = useController({ control, name: "lateralId" });
  const branchId = useController({ control, name: "branchId" });
  const reason = useController({ control, name: "reason" });
  const lateralDepth = useController({ control, name: "lateralDepth" });
  const surfaceType = useController({ control, name: "surfaceType" });
  const notes = useController({ control, name: "notes" });

  const { lateralIds, branchIds } = useLateralBranchSuggestions({
    projectId,
    address: address.field.value,
    enabled: true,
  });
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
        label="Reason"
        value={reason.field.value}
        onChange={reason.field.onChange}
        required
        error={reason.fieldState.error?.message}
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label="Depth (inches)"
          value={lateralDepth.field.value === "" ? "" : String(lateralDepth.field.value)}
          onChange={(v) => lateralDepth.field.onChange(v === "" ? "" : Number(v))}
          required
          type="number"
          suffix="in"
          error={lateralDepth.fieldState.error?.message}
        />
        <SurfaceTypeSelect
          value={surfaceType.field.value}
          onChange={surfaceType.field.onChange}
          error={surfaceType.fieldState.error?.message}
        />
      </div>
      <NotesField value={notes.field.value} onChange={notes.field.onChange} />
    </>
  );
}
