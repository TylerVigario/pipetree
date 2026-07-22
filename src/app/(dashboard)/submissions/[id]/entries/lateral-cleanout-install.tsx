"use client";

/**
 * Lateral cleanout install entry kind module — owns the form-state
 * type, defaults, serializer, edit-mode initializer, and Fields
 * component for the lateral cleanout install entry. Records the
 * outcome of completed cleanout install work tied to a lateral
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
import type { LateralCleanoutInstallInput } from "@/lib/submissions/entries/lateral-cleanout-install";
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

/** SINGLE SOURCE for the lateral-cleanout-install form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation. The `.transform`
 *  replaces the old hand-written serializer. No cross-field refinement —
 *  the install entry carries no result code. */
export const lateralCleanoutInstallFormSchema = z
  .object({
    kind: z.literal("lateralCleanoutInstall"),
    address: uiAddressRequired(),
    lateralId: z.string().min(1, "Lateral ID is required"),
    installLocation: z.string().min(1, "Install location is required"),
    depth: uiNumberOptional(),
    materials: z.string().min(1, "Materials are required"),
    notes: z.string().nullable(),
  })
  .transform(
    (
      val,
    ): {
      kind: "lateralCleanoutInstall";
      notes: string | null;
      lateralCleanoutInstall: LateralCleanoutInstallInput;
    } => ({
      kind: "lateralCleanoutInstall",
      notes: val.notes,
      lateralCleanoutInstall: {
        propertyId: val.address,
        lateralId: val.lateralId,
        installLocation: val.installLocation,
        depth: val.depth,
        materials: val.materials,
      },
    }),
  );

export type LateralCleanoutInstallForm = z.input<typeof lateralCleanoutInstallFormSchema>;
export type LateralCleanoutInstallPayload = z.output<typeof lateralCleanoutInstallFormSchema>;

export function getLateralCleanoutInstallDefaults(): LateralCleanoutInstallForm {
  return {
    kind: "lateralCleanoutInstall",
    address: { propertyId: null },
    lateralId: "L1",
    installLocation: "",
    depth: "",
    materials: "",
    notes: null,
  };
}

export function lateralCleanoutInstallToFormInitial(
  entry: LoadedEntryByKind<"lateralCleanoutInstall">,
): LateralCleanoutInstallForm {
  return {
    kind: "lateralCleanoutInstall",
    address: propertyToAddress(entry.property),
    lateralId: entry.lateralId,
    installLocation: entry.installLocation,
    depth: entry.depth ?? "",
    materials: entry.materials,
    notes: entry.entry.notes,
  };
}

export function LateralCleanoutInstallFields({
  projectId,
  projectLocation,
}: {
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
}) {
  const { control } = useFormContext<LateralCleanoutInstallForm>();

  const address = useController({ control, name: "address" });
  const lateralId = useController({ control, name: "lateralId" });
  const installLocation = useController({ control, name: "installLocation" });
  const depth = useController({ control, name: "depth" });
  const materials = useController({ control, name: "materials" });
  const notes = useController({ control, name: "notes" });

  const { lateralIds } = useLateralBranchSuggestions({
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
        label="Install Location"
        value={installLocation.field.value}
        onChange={installLocation.field.onChange}
        required
        placeholder="Front yard"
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
          placeholder='3&apos; 4" Sch-40 PVC, 2x 4" CI-PL Fernco...'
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
