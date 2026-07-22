"use client";

/**
 * Branch cleanout install entry kind module — owns the form-state
 * type, defaults, serializer, edit-mode initializer, and Fields
 * component for the branch cleanout install entry. Records the
 * outcome of completed cleanout install work tied to a branch
 * cleanout request. Imported by entry-form.tsx's dispatch switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Lateral / Branch cleanout install"
 *     (field visibility, defaults, required rules)
 */

import { z } from "zod";
import { useController, useFormContext } from "react-hook-form";
import { IdInput } from "@/components/ui/id-input";
import type { BranchCleanoutInstallInput } from "@/lib/submissions/entries/branch-cleanout-install";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import {
  AddressBlock,
  FieldError,
  NotesField,
  TextField,
  propertyToAddress,
  uiAddressRequired,
  uiNumberOptional,
  useLateralBranchSuggestions,
} from "./shared";

/** SINGLE SOURCE for the branch-cleanout-install form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation. The `.transform`
 *  replaces the old hand-written serializer. No cross-field refinement —
 *  the install entry carries no result code. */
export const branchCleanoutInstallFormSchema = z
  .object({
    kind: z.literal("branchCleanoutInstall"),
    address: uiAddressRequired(),
    lateralId: z.string().min(1, "Lateral ID is required"),
    branchId: z.string().min(1, "Branch ID is required"),
    installLocation: z.string().min(1, "Install location is required"),
    depth: uiNumberOptional(),
    materials: z.string().min(1, "Materials are required"),
    notes: z.string().nullable(),
  })
  .transform(
    (
      val,
    ): {
      kind: "branchCleanoutInstall";
      notes: string | null;
      branchCleanoutInstall: BranchCleanoutInstallInput;
    } => ({
      kind: "branchCleanoutInstall",
      notes: val.notes,
      branchCleanoutInstall: {
        propertyId: val.address,
        lateralId: val.lateralId,
        branchId: val.branchId,
        installLocation: val.installLocation,
        depth: val.depth,
        materials: val.materials,
      },
    }),
  );

export type BranchCleanoutInstallForm = z.input<typeof branchCleanoutInstallFormSchema>;
export type BranchCleanoutInstallPayload = z.output<typeof branchCleanoutInstallFormSchema>;

export function getBranchCleanoutInstallDefaults(): BranchCleanoutInstallForm {
  return {
    kind: "branchCleanoutInstall",
    address: { propertyId: null },
    lateralId: "L1",
    branchId: "B1",
    installLocation: "",
    depth: "",
    materials: "",
    notes: null,
  };
}

export function branchCleanoutInstallToFormInitial(
  entry: LoadedEntryByKind<"branchCleanoutInstall">,
): BranchCleanoutInstallForm {
  return {
    kind: "branchCleanoutInstall",
    address: propertyToAddress(entry.property),
    lateralId: entry.lateralId,
    branchId: entry.branchId,
    installLocation: entry.installLocation,
    depth: entry.depth ?? "",
    materials: entry.materials,
    notes: entry.entry.notes,
  };
}

export function BranchCleanoutInstallFields({
  projectId,
  projectLocation,
}: {
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
}) {
  const { control } = useFormContext<BranchCleanoutInstallForm>();

  const address = useController({ control, name: "address" });
  const lateralId = useController({ control, name: "lateralId" });
  const branchId = useController({ control, name: "branchId" });
  const installLocation = useController({ control, name: "installLocation" });
  const depth = useController({ control, name: "depth" });
  const materials = useController({ control, name: "materials" });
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
        label="Install Location"
        value={installLocation.field.value}
        onChange={installLocation.field.onChange}
        required
        error={installLocation.fieldState.error?.message}
      />
      <TextField
        label="Depth"
        value={depth.field.value === "" ? "" : String(depth.field.value)}
        onChange={(v) => depth.field.onChange(v === "" ? "" : Number(v))}
        placeholder="Optional"
        type="number"
        error={depth.fieldState.error?.message}
      />
      <div>
        <label className="block text-sm font-medium text-gray-700 mb-1">
          Materials <span className="text-red-500">*</span>
        </label>
        <textarea
          value={materials.field.value}
          onChange={(e) => materials.field.onChange(e.target.value)}
          required
          rows={3}
          className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
        />
        <FieldError error={materials.fieldState.error?.message} />
      </div>
      <NotesField
        value={notes.field.value}
        onChange={notes.field.onChange}
        error={notes.fieldState.error?.message}
      />
    </>
  );
}
