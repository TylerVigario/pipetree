"use client";

/**
 * Traffic control request entry kind module — owns the form-state
 * type, defaults, serializer, edit-mode initializer, and Fields
 * component for the traffic control request entry. Collects what
 * traffic control coverage is needed. Imported by entry-form.tsx's
 * dispatch switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Traffic control request" (field
 *     visibility, defaults, required rules)
 */

import { z } from "zod";
import { useController, useFormContext } from "react-hook-form";
import { AccessPointInput } from "@/components/ui/access-point-input";
import { AccessPointType, PipeSystem } from "@/lib/enum-metadata";
import { MAINLINE_ACCESS_POINT_TYPES } from "@/lib/access-points/access-points";

import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import type { TrafficControlRequestInput } from "@/lib/submissions/entries/traffic-control-request";
import { refineSingleAccessPoint } from "@/lib/submissions/entries/refinements";
import {
  NotesField,
  SystemPicker,
  TextField,
  enumRequired,
  filterBySystem,
  mergeSiblings,
  useApSuggestions,
} from "./shared";
import type { SiblingAccessPointId } from "../submission-helpers";

/** SINGLE SOURCE for the traffic-control-request form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation (per-field errors). The
 *  `.transform` replaces the old hand-written serializer; the shared
 *  `refineSingleAccessPoint` refinement is reused from the wire layer so the
 *  `accessId` requirement for numbered access-point types surfaces inline. */
export const trafficControlRequestFormSchema = z
  .object({
    kind: z.literal("trafficControlRequest"),
    pipeSystem: z.nativeEnum(PipeSystem),
    accessType: enumRequired(AccessPointType, "Access point is required"),
    accessId: z.string(),
    reason: z.string().min(1, "Reason is required"),
    notes: z.string().nullable(),
  })
  .superRefine(refineSingleAccessPoint)
  .transform(
    (
      val,
    ): {
      kind: "trafficControlRequest";
      notes: string | null;
      trafficControlRequest: TrafficControlRequestInput;
    } => ({
      kind: "trafficControlRequest",
      notes: val.notes,
      trafficControlRequest: {
        pipeSystem: val.pipeSystem,
        accessType: val.accessType,
        accessId: val.accessId,
        reason: val.reason,
      },
    }),
  );

export type TrafficControlRequestForm = z.input<typeof trafficControlRequestFormSchema>;
export type TrafficControlRequestPayload = z.output<typeof trafficControlRequestFormSchema>;

export function getTrafficControlRequestDefaults(): TrafficControlRequestForm {
  return {
    kind: "trafficControlRequest",
    pipeSystem: PipeSystem.sewer,
    accessType: null,
    accessId: "",
    reason: "",
    notes: null,
  };
}

export function trafficControlRequestToFormInitial(
  entry: LoadedEntryByKind<"trafficControlRequest">,
): TrafficControlRequestForm {
  return {
    kind: "trafficControlRequest",
    pipeSystem: entry.pipeSystem,
    accessType: entry.accessType,
    accessId: entry.accessId,
    reason: entry.reason,
    notes: entry.entry.notes,
  };
}

export function TrafficControlRequestFields({
  siblingAccessPointIds,
  projectId,
}: {
  siblingAccessPointIds: SiblingAccessPointId[];
  projectId: number;
}) {
  const { control } = useFormContext<TrafficControlRequestForm>();
  const pipeSystem = useController({ control, name: "pipeSystem" });
  const accessType = useController({ control, name: "accessType" });
  const accessId = useController({ control, name: "accessId" });
  const reason = useController({ control, name: "reason" });
  const notes = useController({ control, name: "notes" });

  const mainlineTypes = filterBySystem(MAINLINE_ACCESS_POINT_TYPES, pipeSystem.field.value);
  const api = useApSuggestions({
    projectId,
    type: accessType.field.value,
    pipeSystem: pipeSystem.field.value,
    enabled: true,
  });
  const suggestions = accessType.field.value
    ? mergeSiblings({
        apiSuggestions: api,
        siblings: siblingAccessPointIds,
        type: accessType.field.value,
        pipeSystem: pipeSystem.field.value,
        scopePropertyId: null,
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
      <AccessPointInput
        label="Access Point"
        types={mainlineTypes}
        type={accessType.field.value}
        id={accessId.field.value}
        onChange={(next) => {
          accessType.field.onChange(next.type);
          accessId.field.onChange(next.id);
        }}
        required
        suggestions={suggestions}
        error={accessType.fieldState.error?.message ?? accessId.fieldState.error?.message}
      />
      <TextField
        label="Reason"
        value={reason.field.value}
        onChange={reason.field.onChange}
        required
        placeholder="Lane closure needed for setup"
        error={reason.fieldState.error?.message}
      />
      <NotesField value={notes.field.value} onChange={notes.field.onChange} />
    </>
  );
}
