"use client";

/**
 * Customer access entry kind module — owns the form-state type,
 * defaults, serializer, edit-mode initializer, and Fields component
 * for the customer access entry. Outcome-driven (no_answer / tag_left
 * / scheduled / denied). Imported by entry-form.tsx's dispatch switches.
 *
 * Specs:
 *   - docs/architecture/entry-kind-modules.md (organization rule:
 *     per-kind code lives in per-kind files; orchestrator stays a
 *     dispatch table over `kind`)
 *   - docs/entry/entry-form.md § "Customer access" (field visibility,
 *     defaults, required rules)
 */

import { z } from "zod";
import { useController, useFormContext } from "react-hook-form";
import { AccessOutcome, AccessOutcomeLabel } from "@/lib/enum-metadata";
import { formatInstantTimeInput, formatInstantDateTimeInput } from "@/lib/timezone";
import type { CustomerAccessInput } from "@/lib/submissions/entries/customer-access";
import type { LoadedEntryByKind } from "@/lib/submissions/entries/load";
import {
  attemptTimeSchema,
  refineScheduledAccess,
  scheduledReturnSchema,
} from "@/lib/submissions/entries/refinements";
import {
  AddressBlock,
  NotesField,
  TextField,
  propertyToAddress,
  uiAddressRequired,
} from "./shared";

/** SINGLE SOURCE for the customer-access form: `z.input` is the
 *  operator-facing form state, `z.output` is the saved wire payload, and
 *  the schema itself is the zodResolver validation (per-field errors). The
 *  `.transform` replaces the old hand-written serializer; the shared
 *  `refineScheduledAccess` refinement is reused from the wire layer so the
 *  scheduled-return requirement surfaces inline on the `scheduledReturn`
 *  field. */
export const customerAccessFormSchema = z
  .object({
    kind: z.literal("customerAccess"),
    address: uiAddressRequired(),
    attemptTime: attemptTimeSchema,
    outcome: z.nativeEnum(AccessOutcome),
    scheduledReturn: scheduledReturnSchema,
    contactName: z.string().nullable(),
    contactPhone: z.string().nullable(),
    notes: z.string().nullable(),
  })
  .superRefine(refineScheduledAccess)
  .transform(
    (
      val,
    ): {
      kind: "customerAccess";
      notes: string | null;
      customerAccess: CustomerAccessInput;
    } => ({
      kind: "customerAccess",
      notes: val.notes,
      customerAccess: {
        propertyId: val.address,
        // Send the operator's raw wall-clock values. The server resolves them to
        // instants in the operating zone (it owns APP_TIMEZONE) — the client
        // never does zone math. See CustomerAccessInput.
        attemptTime: val.attemptTime,
        outcome: val.outcome,
        scheduledReturn:
          val.outcome === AccessOutcome.scheduled && val.scheduledReturn
            ? val.scheduledReturn
            : null,
        contactName: val.contactName,
        contactPhone: val.contactPhone,
      },
    }),
  );

export type CustomerAccessForm = z.input<typeof customerAccessFormSchema>;
export type CustomerAccessPayload = z.output<typeof customerAccessFormSchema>;

/** Order matters here — drives the <select> render order. The enum's
 *  declaration order would put `denied` before `tag_left`; the
 *  operator-facing flow keeps "Door tag left" next to "No answer"
 *  (both attempted-but-failed) and surfaces "Denied" / "Scheduled"
 *  last. */
const OUTCOME_ORDER: readonly AccessOutcome[] = [
  AccessOutcome.no_answer,
  AccessOutcome.tag_left,
  AccessOutcome.scheduled,
  AccessOutcome.denied,
];

export function getCustomerAccessDefaults(): CustomerAccessForm {
  return {
    kind: "customerAccess",
    address: { propertyId: null },
    attemptTime: new Date().toTimeString().slice(0, 5),
    outcome: AccessOutcome.no_answer,
    scheduledReturn: null,
    contactName: null,
    contactPhone: null,
    notes: null,
  };
}

export function customerAccessToFormInitial(
  entry: LoadedEntryByKind<"customerAccess">,
  timeZone: string,
): CustomerAccessForm {
  return {
    kind: "customerAccess",
    address: propertyToAddress(entry.property),
    // Hydrate the wall-clock inputs from the stored instants, formatted in the
    // operating zone (passed in — the client doesn't own the zone). The
    // work-day is implicit from the submission.
    attemptTime: formatInstantTimeInput(entry.attemptedAt, timeZone),
    outcome: entry.outcome,
    scheduledReturn: entry.scheduledReturn
      ? formatInstantDateTimeInput(entry.scheduledReturn, timeZone)
      : null,
    contactName: entry.contactName,
    contactPhone: entry.contactPhone,
    notes: entry.entry.notes,
  };
}

export function CustomerAccessFields({
  projectId,
  projectLocation,
}: {
  projectId: number;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
}) {
  const { control } = useFormContext<CustomerAccessForm>();
  const address = useController({ control, name: "address" });
  const attemptTime = useController({ control, name: "attemptTime" });
  const outcome = useController({ control, name: "outcome" });
  const scheduledReturn = useController({ control, name: "scheduledReturn" });
  const contactName = useController({ control, name: "contactName" });
  const contactPhone = useController({ control, name: "contactPhone" });
  const notes = useController({ control, name: "notes" });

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
        <TextField
          label="Time"
          value={attemptTime.field.value}
          onChange={attemptTime.field.onChange}
          required
          type="time"
        />
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Outcome <span className="text-red-500">*</span>
          </label>
          <select
            value={outcome.field.value}
            onChange={(e) => outcome.field.onChange(e.target.value)}
            required
            className="w-full px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-[#1e3a5f]"
          >
            {OUTCOME_ORDER.map((code) => (
              <option key={code} value={code}>
                {AccessOutcomeLabel[code]}
              </option>
            ))}
          </select>
          {outcome.fieldState.error?.message && (
            <p className="mt-1 text-xs text-red-600">{outcome.fieldState.error.message}</p>
          )}
        </div>
      </div>
      {outcome.field.value === AccessOutcome.scheduled && (
        <div className="rounded-md border border-dashed border-blue-300 p-3 bg-blue-50/50 space-y-3">
          <TextField
            label="Scheduled return"
            value={scheduledReturn.field.value ?? ""}
            onChange={(v) => scheduledReturn.field.onChange(v || null)}
            required
            type="datetime-local"
            error={scheduledReturn.fieldState.error?.message}
          />
          <div className="grid grid-cols-2 gap-3">
            <TextField
              label="Contact name"
              value={contactName.field.value ?? ""}
              onChange={(v) => contactName.field.onChange(v || null)}
              placeholder="Who did you speak to? (optional)"
            />
            <TextField
              label="Contact phone"
              value={contactPhone.field.value ?? ""}
              onChange={(v) => contactPhone.field.onChange(v || null)}
              type="tel"
              placeholder="(555) 123-4567 (optional)"
            />
          </div>
        </div>
      )}
      <NotesField
        value={notes.field.value}
        onChange={notes.field.onChange}
        placeholder="What happened — no answer, tag left, denied access reason, etc."
      />
    </>
  );
}
