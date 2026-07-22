"use client";

/**
 * Mainline jetting request entry kind module — owns the form-state
 * type, defaults, serializer, edit-mode initializer, and Fields
 * component for the mainline jetting request entry. Collects what
 * needs to be jetted; resolution happens in the sibling
 * mainline-jetting kind. Imported by entry-form.tsx's dispatch
 * switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Mainline jetting request" (field
 *     visibility, defaults, required rules)
 */

import { z } from "zod";
import { useController, useFormContext } from "react-hook-form";
import { AccessPointInput } from "@/components/ui/access-point-input";
import { AccessPointType, PipeSystem } from "@/lib/enum-metadata";
import { MAINLINE_ACCESS_POINT_TYPES } from "@/lib/access-points/access-points";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import type { MainlineJettingRequestInput } from "@/lib/submissions/entries/mainline-jetting-request";
import { refineAccessPointPair } from "@/lib/submissions/entries/refinements";
import {
  JettingFlagsRow,
  NotesField,
  SystemPicker,
  TextField,
  enumRequired,
  filterBySystem,
  mergeSiblings,
  useApSuggestions,
} from "./shared";
import type { SiblingAccessPointId } from "../submission-helpers";

/** SINGLE SOURCE for the mainline-jetting-request form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and the
 *  schema itself is the zodResolver validation (per-field errors). The
 *  `.transform` replaces the old hand-written serializer; the shared
 *  `refineAccessPointPair` is reused from the wire layer so `fromId`/`toId`
 *  surface the same rules inline. Jetting requests carry no `resultCode`, so
 *  there is no `refineResultNotes`. */
export const mainlineJettingRequestFormSchema = z
  .object({
    kind: z.literal("mainlineJettingRequest"),
    pipeSystem: z.nativeEnum(PipeSystem),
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
      kind: "mainlineJettingRequest";
      notes: string | null;
      mainlineJettingRequest: MainlineJettingRequestInput;
    } => ({
      kind: "mainlineJettingRequest",
      notes: val.notes,
      mainlineJettingRequest: {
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

export type MainlineJettingRequestForm = z.input<typeof mainlineJettingRequestFormSchema>;
export type MainlineJettingRequestPayload = z.output<typeof mainlineJettingRequestFormSchema>;

export function getMainlineJettingRequestDefaults(): MainlineJettingRequestForm {
  return {
    kind: "mainlineJettingRequest",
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

export function mainlineJettingRequestToFormInitial(
  entry: LoadedEntryByKind<"mainlineJettingRequest">,
): MainlineJettingRequestForm {
  return {
    kind: "mainlineJettingRequest",
    pipeSystem: entry.pipeSystem,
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

export function MainlineJettingRequestFields({
  siblingAccessPointIds,
  projectId,
}: {
  siblingAccessPointIds: SiblingAccessPointId[];
  projectId: number;
}) {
  const { control } = useFormContext<MainlineJettingRequestForm>();

  const pipeSystem = useController({ control, name: "pipeSystem" });
  const fromType = useController({ control, name: "fromType" });
  const fromId = useController({ control, name: "fromId" });
  const toType = useController({ control, name: "toType" });
  const toId = useController({ control, name: "toId" });
  const reason = useController({ control, name: "reason" });
  const dewatering = useController({ control, name: "dewatering" });
  const plugRequired = useController({ control, name: "plugRequired" });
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
