"use client";

/**
 * Lateral jetting request entry kind module — owns the form-state
 * type, defaults, serializer, edit-mode initializer, and Fields
 * component for the lateral jetting request entry. Collects what
 * needs to be jetted; resolution happens in the sibling
 * lateral-jetting kind. Imported by entry-form.tsx's dispatch
 * switches.
 *
 * Point-to-point: like the lateral inspection, a jetting request
 * specifies the from→to access-point pair it covers. The pair starts
 * blank — the operator picks the run explicitly (no pre-filled default;
 * a pre-filled whole-line is wrong-once), enforced by the create
 * schema's refineAccessPointPair. pipeSystem mirrors the inspection:
 * fixed to sewer, not asked (laterals are sewer-only today).
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Lateral jetting request" (field
 *     visibility, defaults, required rules)
 */

import { z } from "zod";
import { useController, useFormContext } from "react-hook-form";
import { AccessPointInput } from "@/components/ui/access-point-input";
import { IdInput } from "@/components/ui/id-input";
import { AccessPointType, PipeSystem } from "@/lib/enum-metadata";
import { LATERAL_ACCESS_POINT_TYPES } from "@/lib/access-points/access-points";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import type { LateralJettingRequestInput } from "@/lib/submissions/entries/lateral-jetting-request";
import { refineAccessPointPair } from "@/lib/submissions/entries/refinements";
import {
  AddressBlock,
  JettingFlagsRow,
  NotesField,
  TextField,
  enumRequired,
  filterBySystem,
  mergeSiblings,
  propertyToAddress,
  uiAddressRequired,
  useApSuggestions,
  useLateralBranchSuggestions,
} from "./shared";
import type { SiblingAccessPointId } from "../submission-helpers";

/** SINGLE SOURCE for the lateral-jetting-request form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and the
 *  schema itself is the zodResolver validation (per-field errors). The
 *  `.transform` replaces the old hand-written serializer; the shared
 *  `refineAccessPointPair` is reused from the wire layer so `fromId`/`toId`
 *  surface the same rules inline. Jetting requests carry no `resultCode`, so
 *  there is no `refineResultNotes`. */
export const lateralJettingRequestFormSchema = z
  .object({
    kind: z.literal("lateralJettingRequest"),
    address: uiAddressRequired(),
    lateralId: z.string().min(1, "Lateral ID is required"),
    pipeSystem: z.literal(PipeSystem.sewer),
    fromType: enumRequired(AccessPointType, "From access point is required"),
    fromId: z.string(),
    toType: enumRequired(AccessPointType, "To access point is required"),
    toId: z.string(),
    reason: z.string().min(1, "Reason is required"),
    dewatering: z.boolean(),
    plugRequired: z.boolean(),
    notes: z.string().nullable(),
  })
  .superRefine((val, ctx) => {
    refineAccessPointPair(val, ctx);
  })
  .transform(
    (
      val,
    ): {
      kind: "lateralJettingRequest";
      notes: string | null;
      lateralJettingRequest: LateralJettingRequestInput;
    } => ({
      kind: "lateralJettingRequest",
      notes: val.notes,
      lateralJettingRequest: {
        propertyId: val.address,
        lateralId: val.lateralId,
        pipeSystem: val.pipeSystem,
        fromType: val.fromType,
        fromId: val.fromId,
        toType: val.toType,
        toId: val.toId,
        reason: val.reason,
        dewatering: val.dewatering,
        plugRequired: val.plugRequired,
      },
    }),
  );

export type LateralJettingRequestForm = z.input<typeof lateralJettingRequestFormSchema>;
export type LateralJettingRequestPayload = z.output<typeof lateralJettingRequestFormSchema>;

export function getLateralJettingRequestDefaults(): LateralJettingRequestForm {
  return {
    kind: "lateralJettingRequest",
    address: { propertyId: null },
    lateralId: "L1",
    // from/to start blank — the operator picks the run explicitly (the
    // create schema enforces it). A pre-filled whole-line is a wrong-once
    // default: it looks valid and gets submitted unchanged when a specific
    // segment was meant. Matches the mainline jetting request.
    pipeSystem: PipeSystem.sewer,
    fromType: null,
    fromId: "",
    toType: null,
    toId: "",
    reason: "",
    dewatering: false,
    plugRequired: false,
    notes: null,
  };
}

export function lateralJettingRequestToFormInitial(
  entry: LoadedEntryByKind<"lateralJettingRequest">,
): LateralJettingRequestForm {
  return {
    kind: "lateralJettingRequest",
    address: propertyToAddress(entry.property),
    lateralId: entry.lateralId,
    // Pinned: lateral/branch kinds are sewer-only (rows are migrated;
    // the schema rejects anything else anyway).
    pipeSystem: PipeSystem.sewer,
    fromType: entry.fromType,
    fromId: entry.fromId,
    toType: entry.toType,
    toId: entry.toId,
    reason: entry.reason,
    dewatering: entry.dewatering,
    plugRequired: entry.plugRequired,
    notes: entry.entry.notes,
  };
}

export function LateralJettingRequestFields({
  siblingAccessPointIds,
  projectId,
  projectLocation,
}: {
  siblingAccessPointIds: SiblingAccessPointId[];
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
}) {
  const { control } = useFormContext<LateralJettingRequestForm>();

  const address = useController({ control, name: "address" });
  const lateralId = useController({ control, name: "lateralId" });
  const pipeSystem = useController({ control, name: "pipeSystem" });
  const fromType = useController({ control, name: "fromType" });
  const fromId = useController({ control, name: "fromId" });
  const toType = useController({ control, name: "toType" });
  const toId = useController({ control, name: "toId" });
  const reason = useController({ control, name: "reason" });
  const dewatering = useController({ control, name: "dewatering" });
  const plugRequired = useController({ control, name: "plugRequired" });
  const notes = useController({ control, name: "notes" });

  const { lateralIds } = useLateralBranchSuggestions({
    projectId,
    pipeSystem: pipeSystem.field.value,
    address: address.field.value,
    enabled: true,
  });

  // Address-scoped like the lateral inspection: access-point id
  // suggestions only merge siblings sharing this Property.
  const scope: number | null = address.field.value.propertyId;
  const scopedTypes = filterBySystem(LATERAL_ACCESS_POINT_TYPES, pipeSystem.field.value);
  const fromApi = useApSuggestions({
    projectId,
    type: fromType.field.value,
    pipeSystem: pipeSystem.field.value,
    address: address.field.value,
    enabled: true,
  });
  const toApi = useApSuggestions({
    projectId,
    type: toType.field.value,
    pipeSystem: pipeSystem.field.value,
    address: address.field.value,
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
        label="Reason"
        value={reason.field.value}
        onChange={reason.field.onChange}
        required
        placeholder="Blockage at 120ft, debris"
        error={reason.fieldState.error?.message}
      />
      <JettingFlagsRow
        dewatering={dewatering.field.value}
        plugRequired={plugRequired.field.value}
        onChange={(p) => {
          if (p.dewatering !== undefined) dewatering.field.onChange(p.dewatering);
          if (p.plugRequired !== undefined) plugRequired.field.onChange(p.plugRequired);
        }}
      />
      <NotesField
        value={notes.field.value}
        onChange={notes.field.onChange}
        error={notes.fieldState.error?.message}
      />
    </>
  );
}
