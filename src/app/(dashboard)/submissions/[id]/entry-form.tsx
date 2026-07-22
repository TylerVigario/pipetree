"use client";

/**
 * Per-type entry forms, one dispatcher.
 *
 * 20 typed entry shapes. Each kind owns a single zod schema
 * (`<kind>FormSchema` in its module) that is the SSOT for three things:
 * the operator-facing form type (`z.input`), the zodResolver validation
 * (per-field errors), and the form→wire transform (`z.output`, pinned to
 * the server `<Type>Input`). The orchestrator picks the schema + Fields
 * component by the immutable `initial.kind`; the form component IS the
 * type discriminator at the call site.
 *
 * Tap / branch sub-arrays use a string-or-number `location` in
 * operator-facing state (the operator may type fractional footage into a
 * partial text field); the schema's `.transform` coerces it to a number as
 * it emits the typed `<Type>Input`.
 */

import { useEffect, useMemo } from "react";
import { useForm, FormProvider } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { cn } from "@/lib/utils";
import { type AttachmentCategory, EntryType } from "@/lib/enum-metadata";
import type { SiblingAccessPointId } from "./submission-helpers";
import { selectDraftAttachments, useSubmissionState } from "@/lib/submissions/editor-store";
import { NoteFields, getNoteDefaults, noteFormSchema, type NoteForm } from "./entries/note";
import {
  LateralInspectionFields,
  getLateralInspectionDefaults,
  lateralInspectionFormSchema,
  type LateralInspectionForm,
} from "./entries/lateral-inspection";
import {
  BranchInspectionFields,
  getBranchInspectionDefaults,
  branchInspectionFormSchema,
  type BranchInspectionForm,
} from "./entries/branch-inspection";
import {
  MainlineInspectionFields,
  getMainlineInspectionDefaults,
  mainlineInspectionFormSchema,
  type MainlineInspectionForm,
} from "./entries/mainline-inspection";
import {
  LateralJettingFields,
  getLateralJettingDefaults,
  lateralJettingFormSchema,
  type LateralJettingForm,
} from "./entries/lateral-jetting";
import {
  BranchJettingFields,
  getBranchJettingDefaults,
  branchJettingFormSchema,
  type BranchJettingForm,
} from "./entries/branch-jetting";
import {
  MainlineJettingFields,
  getMainlineJettingDefaults,
  mainlineJettingFormSchema,
  type MainlineJettingForm,
} from "./entries/mainline-jetting";
import {
  LateralCleaningFields,
  getLateralCleaningDefaults,
  lateralCleaningFormSchema,
  type LateralCleaningForm,
} from "./entries/lateral-cleaning";
import {
  BranchCleaningFields,
  getBranchCleaningDefaults,
  branchCleaningFormSchema,
  type BranchCleaningForm,
} from "./entries/branch-cleaning";
import {
  LateralCleanoutInstallFields,
  getLateralCleanoutInstallDefaults,
  lateralCleanoutInstallFormSchema,
  type LateralCleanoutInstallForm,
} from "./entries/lateral-cleanout-install";
import {
  BranchCleanoutInstallFields,
  getBranchCleanoutInstallDefaults,
  branchCleanoutInstallFormSchema,
  type BranchCleanoutInstallForm,
} from "./entries/branch-cleanout-install";
import {
  LateralJettingRequestFields,
  getLateralJettingRequestDefaults,
  lateralJettingRequestFormSchema,
  type LateralJettingRequestForm,
} from "./entries/lateral-jetting-request";
import {
  BranchJettingRequestFields,
  getBranchJettingRequestDefaults,
  branchJettingRequestFormSchema,
  type BranchJettingRequestForm,
} from "./entries/branch-jetting-request";
import {
  MainlineJettingRequestFields,
  getMainlineJettingRequestDefaults,
  mainlineJettingRequestFormSchema,
  type MainlineJettingRequestForm,
} from "./entries/mainline-jetting-request";
import {
  LateralCleanoutRequestFields,
  getLateralCleanoutRequestDefaults,
  lateralCleanoutRequestFormSchema,
  type LateralCleanoutRequestForm,
} from "./entries/lateral-cleanout-request";
import {
  BranchCleanoutRequestFields,
  getBranchCleanoutRequestDefaults,
  branchCleanoutRequestFormSchema,
  type BranchCleanoutRequestForm,
} from "./entries/branch-cleanout-request";
import {
  CustomerAccessFields,
  getCustomerAccessDefaults,
  customerAccessFormSchema,
  type CustomerAccessForm,
} from "./entries/customer-access";
import {
  TrafficControlRequestFields,
  getTrafficControlRequestDefaults,
  trafficControlRequestFormSchema,
  type TrafficControlRequestForm,
} from "./entries/traffic-control-request";
import {
  RepairRequestFields,
  getRepairRequestDefaults,
  repairRequestFormSchema,
  type RepairRequestForm,
} from "./entries/repair-request";
import {
  AddressNoteFields,
  getAddressNoteDefaults,
  addressNoteFormSchema,
  type AddressNoteForm,
} from "./entries/address-note";
import type { MainlineInspectionInput } from "@/lib/submissions/entries/mainline-inspection";
import type { LateralInspectionInput } from "@/lib/submissions/entries/lateral-inspection";
import type { BranchInspectionInput } from "@/lib/submissions/entries/branch-inspection";
import type { CustomerAccessInput } from "@/lib/submissions/entries/customer-access";
import type { MainlineJettingRequestInput } from "@/lib/submissions/entries/mainline-jetting-request";
import type { LateralJettingRequestInput } from "@/lib/submissions/entries/lateral-jetting-request";
import type { BranchJettingRequestInput } from "@/lib/submissions/entries/branch-jetting-request";
import type { MainlineJettingInput } from "@/lib/submissions/entries/mainline-jetting";
import type { LateralJettingInput } from "@/lib/submissions/entries/lateral-jetting";
import type { BranchJettingInput } from "@/lib/submissions/entries/branch-jetting";
import type { LateralCleaningInput } from "@/lib/submissions/entries/lateral-cleaning";
import type { BranchCleaningInput } from "@/lib/submissions/entries/branch-cleaning";
import type { LateralCleanoutRequestInput } from "@/lib/submissions/entries/lateral-cleanout-request";
import type { BranchCleanoutRequestInput } from "@/lib/submissions/entries/branch-cleanout-request";
import type { LateralCleanoutInstallInput } from "@/lib/submissions/entries/lateral-cleanout-install";
import type { BranchCleanoutInstallInput } from "@/lib/submissions/entries/branch-cleanout-install";
import type { TrafficControlRequestInput } from "@/lib/submissions/entries/traffic-control-request";
import type { RepairRequestInput } from "@/lib/submissions/entries/repair-request";
import type { NoteInput } from "@/lib/submissions/entries/note";
import type { AddressNoteInput } from "@/lib/submissions/entries/address-note";
import {
  EntryAttachments,
  type EntryAttachment,
  type EntryAttachmentTarget,
  type EntryCategoryRequirement,
} from "./entry-attachments";

// ============================================================================
// Shared form-state discriminated union
// ============================================================================

/**
 * Operator-facing form state — the union of each kind's `z.input`
 * (`<Kind>Form`). Numeric fields that accept partial typing (distance,
 * passes, tap locations, depth, lateralDepth) are `UiNumber` (`number | ""`);
 * the per-kind schema's `.transform` coerces them to number as it emits the
 * typed `<Type>Input`.
 *
 * The discriminator mirrors `LoadedEntry.kind` from `load.ts` so a
 * reader can narrow from either side with the same tag.
 */

export type EntryFormState =
  | MainlineInspectionForm
  | LateralInspectionForm
  | BranchInspectionForm
  | CustomerAccessForm
  | MainlineJettingRequestForm
  | LateralJettingRequestForm
  | BranchJettingRequestForm
  | MainlineJettingForm
  | LateralJettingForm
  | BranchJettingForm
  | LateralCleaningForm
  | BranchCleaningForm
  | LateralCleanoutRequestForm
  | BranchCleanoutRequestForm
  | LateralCleanoutInstallForm
  | BranchCleanoutInstallForm
  | TrafficControlRequestForm
  | RepairRequestForm
  | NoteForm
  | AddressNoteForm;

/** The union of base-row + typed-child payload emitted on Save. The
 *  orchestrator knows the `kind` already (it mounted this form with
 *  it) and picks the matching typed POST URL. */
export type SavedEntryPayload =
  | {
      kind: "mainlineInspection";
      notes: string | null;
      mainlineInspection: MainlineInspectionInput;
    }
  | { kind: "lateralInspection"; notes: string | null; lateralInspection: LateralInspectionInput }
  | { kind: "branchInspection"; notes: string | null; branchInspection: BranchInspectionInput }
  | { kind: "customerAccess"; notes: string | null; customerAccess: CustomerAccessInput }
  | {
      kind: "mainlineJettingRequest";
      notes: string | null;
      mainlineJettingRequest: MainlineJettingRequestInput;
    }
  | {
      kind: "lateralJettingRequest";
      notes: string | null;
      lateralJettingRequest: LateralJettingRequestInput;
    }
  | {
      kind: "branchJettingRequest";
      notes: string | null;
      branchJettingRequest: BranchJettingRequestInput;
    }
  | { kind: "mainlineJetting"; notes: string | null; mainlineJetting: MainlineJettingInput }
  | { kind: "lateralJetting"; notes: string | null; lateralJetting: LateralJettingInput }
  | { kind: "branchJetting"; notes: string | null; branchJetting: BranchJettingInput }
  | { kind: "lateralCleaning"; notes: string | null; lateralCleaning: LateralCleaningInput }
  | { kind: "branchCleaning"; notes: string | null; branchCleaning: BranchCleaningInput }
  | {
      kind: "lateralCleanoutRequest";
      notes: string | null;
      lateralCleanoutRequest: LateralCleanoutRequestInput;
    }
  | {
      kind: "branchCleanoutRequest";
      notes: string | null;
      branchCleanoutRequest: BranchCleanoutRequestInput;
    }
  | {
      kind: "lateralCleanoutInstall";
      notes: string | null;
      lateralCleanoutInstall: LateralCleanoutInstallInput;
    }
  | {
      kind: "branchCleanoutInstall";
      notes: string | null;
      branchCleanoutInstall: BranchCleanoutInstallInput;
    }
  | {
      kind: "trafficControlRequest";
      notes: string | null;
      trafficControlRequest: TrafficControlRequestInput;
    }
  | { kind: "repairRequest"; notes: string | null; repairRequest: RepairRequestInput }
  | { kind: "note"; notes: string | null; note: NoteInput }
  | { kind: "addressNote"; notes: string | null; addressNote: AddressNoteInput };

// ============================================================================
// Defaults per kind (new draft)
// ============================================================================

/** One-liner default for every typed form kind. Called by the
 *  orchestrator when the operator picks a type from the picker. */
export function getEntryDefaults(kind: EntryFormState["kind"]): EntryFormState {
  switch (kind) {
    case "mainlineInspection":
      return getMainlineInspectionDefaults();
    case "lateralInspection":
      return getLateralInspectionDefaults();
    case "branchInspection":
      return getBranchInspectionDefaults();
    case "customerAccess":
      return getCustomerAccessDefaults();
    case "mainlineJettingRequest":
      return getMainlineJettingRequestDefaults();
    case "lateralJettingRequest":
      return getLateralJettingRequestDefaults();
    case "branchJettingRequest":
      return getBranchJettingRequestDefaults();
    case "mainlineJetting":
      return getMainlineJettingDefaults();
    case "lateralJetting":
      return getLateralJettingDefaults();
    case "branchJetting":
      return getBranchJettingDefaults();
    case "lateralCleaning":
      return getLateralCleaningDefaults();
    case "branchCleaning":
      return getBranchCleaningDefaults();
    case "lateralCleanoutRequest":
      return getLateralCleanoutRequestDefaults();
    case "branchCleanoutRequest":
      return getBranchCleanoutRequestDefaults();
    case "lateralCleanoutInstall":
      return getLateralCleanoutInstallDefaults();
    case "branchCleanoutInstall":
      return getBranchCleanoutInstallDefaults();
    case "trafficControlRequest":
      return getTrafficControlRequestDefaults();
    case "repairRequest":
      return getRepairRequestDefaults();
    case "note":
      return getNoteDefaults();
    case "addressNote":
      return getAddressNoteDefaults();
  }
}

/** Map from typed `EntryType` → form-state `kind`. Used by the
 *  orchestrator where it has the entry-type enum (from a picker click or a
 *  LoadedEntry). Grouping constant, not a behavioral helper. */
export const KIND_BY_ENTRY_TYPE = {
  [EntryType.mainline_inspection]: "mainlineInspection",
  [EntryType.lateral_inspection]: "lateralInspection",
  [EntryType.branch_inspection]: "branchInspection",
  [EntryType.customer_access]: "customerAccess",
  [EntryType.mainline_jetting_request]: "mainlineJettingRequest",
  [EntryType.lateral_jetting_request]: "lateralJettingRequest",
  [EntryType.branch_jetting_request]: "branchJettingRequest",
  [EntryType.mainline_jetting]: "mainlineJetting",
  [EntryType.lateral_jetting]: "lateralJetting",
  [EntryType.branch_jetting]: "branchJetting",
  [EntryType.lateral_cleaning]: "lateralCleaning",
  [EntryType.branch_cleaning]: "branchCleaning",
  [EntryType.lateral_cleanout_request]: "lateralCleanoutRequest",
  [EntryType.branch_cleanout_request]: "branchCleanoutRequest",
  [EntryType.lateral_cleanout_install]: "lateralCleanoutInstall",
  [EntryType.branch_cleanout_install]: "branchCleanoutInstall",
  [EntryType.traffic_control_request]: "trafficControlRequest",
  [EntryType.repair_request]: "repairRequest",
  [EntryType.note]: "note",
  [EntryType.address_note]: "addressNote",
} as const satisfies Record<EntryType, EntryFormState["kind"]>;

/** Per-kind form schema — the single source for each kind's validation
 *  (zodResolver → per-field errors) AND its form→wire transform (the
 *  schema's `.output` is the `SavedEntryPayload` variant the editor saves).
 *  Keyed by the form-state `kind` so the orchestrator picks the right one
 *  from the immutable `initial.kind`. */
const FORM_SCHEMA_BY_KIND = {
  mainlineInspection: mainlineInspectionFormSchema,
  lateralInspection: lateralInspectionFormSchema,
  branchInspection: branchInspectionFormSchema,
  customerAccess: customerAccessFormSchema,
  mainlineJettingRequest: mainlineJettingRequestFormSchema,
  lateralJettingRequest: lateralJettingRequestFormSchema,
  branchJettingRequest: branchJettingRequestFormSchema,
  mainlineJetting: mainlineJettingFormSchema,
  lateralJetting: lateralJettingFormSchema,
  branchJetting: branchJettingFormSchema,
  lateralCleaning: lateralCleaningFormSchema,
  branchCleaning: branchCleaningFormSchema,
  lateralCleanoutRequest: lateralCleanoutRequestFormSchema,
  branchCleanoutRequest: branchCleanoutRequestFormSchema,
  lateralCleanoutInstall: lateralCleanoutInstallFormSchema,
  branchCleanoutInstall: branchCleanoutInstallFormSchema,
  trafficControlRequest: trafficControlRequestFormSchema,
  repairRequest: repairRequestFormSchema,
  note: noteFormSchema,
  addressNote: addressNoteFormSchema,
} as const satisfies Record<EntryFormState["kind"], unknown>;

// The saved wire shape is guaranteed two ways, so no separate assertion is
// needed here: (1) each schema's `.transform` carries an explicit return type
// pinned to its wire `<Type>Input` (so `z.output` IS the wire payload), and
// (2) `useForm<EntryFormState, unknown, SavedEntryPayload>` below type-checks
// that the resolver's output is assignable to `SavedEntryPayload` at the call
// site. A drifted transform fails to compile at its own module or here.

// ============================================================================
// Main component
// ============================================================================

interface EntryFormProps {
  /** Typed initial state. Every field of `EntryFormState` for the
   *  matching kind is set — the caller either got this from
   *  `getEntryDefaults(kind)` (new draft) or converted a `LoadedEntry`
   *  via a type-narrowing helper. */
  initial: EntryFormState;
  /** Called on Save with the typed `<Type>Input` payload ready for
   *  the typed POST / PATCH. `baselinePayload` is the serialized
   *  payload shape of the form's `initial` prop — used by the
   *  editor to build field-level patches against the last known
   *  server state. `null` when the initial state can't be serialized
   *  cleanly (e.g. a new-entry create where defaults leave required
   *  fields like `resultCode` unset); POST flows ignore baseline
   *  anyway, and edit-mode `initial` is always the loaded entry,
   *  so this collapses to "never null in practice for PATCH". */
  onSubmit: (payload: SavedEntryPayload, baselinePayload: SavedEntryPayload | null) => void;
  onCancel: () => void;
  /** Called on every form-state change (debounced auto-save). The
   *  orchestrator stores the raw form state in the draft's jsonb blob
   *  so a reopen matches the operator's exact unsaved work. */
  onDraftSave?: (state: EntryFormState) => void;
  submitLabel: string;
  cancelLabel?: string;
  cancelVariant?: "default" | "destructive";
  saving?: boolean;
  projectLocation?: { lat: number; lng: number; radius?: number } | null;
  projectId: number;
  /** Sibling access-point ids from the current submission (mainline
   *  entries only — lateral/branch IDs come from the API). */
  siblingAccessPointIds?: SiblingAccessPointId[];
  photoConfig?: {
    target: EntryAttachmentTarget;
    requirements: EntryCategoryRequirement[];
    photos: EntryAttachment[];
  };
}

export function EntryForm({
  initial,
  onSubmit,
  onCancel,
  onDraftSave,
  submitLabel,
  cancelLabel = "Close",
  cancelVariant = "default",
  saving,
  projectLocation,
  projectId,
  siblingAccessPointIds = [],
  photoConfig,
}: EntryFormProps) {
  // RHF owns the field state. Each per-kind Fields component reads/writes
  // it via useFormContext, so the orchestrator never reads field values and
  // doesn't re-render on every keystroke. (The house-number affordance lives
  // in the inspection modules that own those fields.) The editor remounts
  // EntryForm via a `key` whenever `initial` changes, so `defaultValues` is
  // always the right seed — no `reset()` needed.
  const methods = useForm<EntryFormState, unknown, SavedEntryPayload>({
    defaultValues: initial,
    // The per-kind zod schema is the validation source (per-field errors
    // surface through each Fields component's useController) AND the
    // form→wire transform. The form is mounted per kind (immutable
    // initial.kind).
    resolver: zodResolver(FORM_SCHEMA_BY_KIND[initial.kind]),
    mode: "onTouched",
  });
  const { watch, handleSubmit: rhfHandleSubmit } = methods;

  // Report field changes to parent for draft auto-save. RHF's watch
  // subscription fires on change only (never on mount), so the prior
  // mountedRef skip-initial guard is no longer needed. The React Compiler
  // lint warns that watch() can't be memoized — irrelevant here: this is a
  // subscription with its own cleanup, not a memoized value.
  useEffect(() => {
    if (!onDraftSave) return;
    // eslint-disable-next-line react-hooks/incompatible-library -- subscription pattern, cleaned up below
    const sub = watch((value) => onDraftSave(value as EntryFormState));
    return () => {
      sub.unsubscribe();
    };
  }, [watch, onDraftSave]);

  // Save-gate count of saved photos by category. Sourced from the
  // editor store for draft scope (the only scope `photoConfig` ever
  // carries from `submission-editor.tsx`); falls back to
  // `photoConfig.photos` for any future entry-scope caller. The
  // store selector returns a stable array reference, so this only
  // re-evaluates when attachments actually change — no more
  // prevPhotoKey id-list sync.
  const draftAttachmentsForGate = useSubmissionState((s) =>
    photoConfig?.target.kind === "draft"
      ? selectDraftAttachments(s, photoConfig.target.draftId)
      : null,
  );
  const photoRequirementsUnmet = useMemo(() => {
    if (!photoConfig) return false;
    const counts = new Map<AttachmentCategory, number>();
    const source: { category: AttachmentCategory }[] =
      draftAttachmentsForGate ?? photoConfig.photos;
    for (const p of source) {
      counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
    }
    return photoConfig.requirements.some(
      (r) => r.required && (counts.get(r.category) ?? 0) < r.minCount,
    );
  }, [photoConfig, draftAttachmentsForGate]);

  // zodResolver calls this only once the form validates, and — because the
  // schema transforms — hands us the SavedEntryPayload directly (the old
  // hand-written serializer is gone). The baseline is the schema's parse of
  // the form's initial state; new-entry defaults are intentionally invalid
  // (required fields unset), so safeParse may fail — POST flows ignore the
  // baseline, and edit-mode initial always parses.
  const onValid = (payload: SavedEntryPayload) => {
    const baseline = FORM_SCHEMA_BY_KIND[initial.kind].safeParse(initial);
    onSubmit(payload, baseline.success ? baseline.data : null);
  };

  return (
    <FormProvider {...methods}>
      {/* noValidate: zodResolver owns validation. Without it, native HTML
          `required` constraint validation can swallow the submit event before
          RHF runs, so per-field zod errors wouldn't surface on a Save click. */}
      <form onSubmit={(e) => void rhfHandleSubmit(onValid)(e)} className="space-y-3" noValidate>
        {initial.kind === "mainlineInspection" && (
          <MainlineInspectionFields
            siblingAccessPointIds={siblingAccessPointIds}
            projectId={projectId}
            projectLocation={projectLocation}
          />
        )}

        {initial.kind === "lateralInspection" && (
          <LateralInspectionFields
            siblingAccessPointIds={siblingAccessPointIds}
            projectId={projectId}
            projectLocation={projectLocation}
          />
        )}

        {initial.kind === "branchInspection" && (
          <BranchInspectionFields
            siblingAccessPointIds={siblingAccessPointIds}
            projectId={projectId}
            projectLocation={projectLocation}
          />
        )}

        {initial.kind === "customerAccess" && (
          <CustomerAccessFields projectId={projectId} projectLocation={projectLocation} />
        )}

        {initial.kind === "mainlineJettingRequest" && (
          <MainlineJettingRequestFields
            siblingAccessPointIds={siblingAccessPointIds}
            projectId={projectId}
          />
        )}

        {initial.kind === "lateralJettingRequest" && (
          <LateralJettingRequestFields
            siblingAccessPointIds={siblingAccessPointIds}
            projectId={projectId}
            projectLocation={projectLocation}
          />
        )}

        {initial.kind === "branchJettingRequest" && (
          <BranchJettingRequestFields
            siblingAccessPointIds={siblingAccessPointIds}
            projectId={projectId}
            projectLocation={projectLocation}
          />
        )}

        {initial.kind === "mainlineJetting" && (
          <MainlineJettingFields
            siblingAccessPointIds={siblingAccessPointIds}
            projectId={projectId}
          />
        )}

        {initial.kind === "lateralJetting" && (
          <LateralJettingFields projectId={projectId} projectLocation={projectLocation} />
        )}

        {initial.kind === "branchJetting" && (
          <BranchJettingFields projectId={projectId} projectLocation={projectLocation} />
        )}

        {initial.kind === "lateralCleaning" && (
          <LateralCleaningFields projectId={projectId} projectLocation={projectLocation} />
        )}

        {initial.kind === "branchCleaning" && (
          <BranchCleaningFields projectId={projectId} projectLocation={projectLocation} />
        )}

        {initial.kind === "lateralCleanoutRequest" && (
          <LateralCleanoutRequestFields projectId={projectId} projectLocation={projectLocation} />
        )}

        {initial.kind === "branchCleanoutRequest" && (
          <BranchCleanoutRequestFields projectId={projectId} projectLocation={projectLocation} />
        )}

        {initial.kind === "lateralCleanoutInstall" && (
          <LateralCleanoutInstallFields projectId={projectId} projectLocation={projectLocation} />
        )}

        {initial.kind === "branchCleanoutInstall" && (
          <BranchCleanoutInstallFields projectId={projectId} projectLocation={projectLocation} />
        )}

        {initial.kind === "trafficControlRequest" && (
          <TrafficControlRequestFields
            siblingAccessPointIds={siblingAccessPointIds}
            projectId={projectId}
          />
        )}

        {initial.kind === "repairRequest" && <RepairRequestFields />}

        {initial.kind === "note" && <NoteFields />}

        {initial.kind === "addressNote" && (
          <AddressNoteFields projectId={projectId} projectLocation={projectLocation} />
        )}

        {/* Actions */}
        <div className="flex items-center gap-2 pt-2 flex-wrap">
          <button
            type="submit"
            disabled={photoRequirementsUnmet}
            className={cn(
              "rounded-md px-4 py-2 text-sm font-medium transition-colors",
              photoRequirementsUnmet
                ? "bg-gray-300 text-gray-500 cursor-not-allowed"
                : "bg-[#1e3a5f] text-white hover:bg-[#2a4d7a]",
            )}
            title={
              photoRequirementsUnmet ? "Required photos must be added before saving" : undefined
            }
          >
            {submitLabel}
          </button>
          <button
            type="button"
            onClick={onCancel}
            className={
              cancelVariant === "destructive"
                ? "rounded-md border border-amber-400 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-800 hover:bg-amber-100 transition-colors"
                : "rounded-md border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors"
            }
          >
            {cancelLabel}
          </button>
          {photoConfig && (
            <EntryAttachments
              target={photoConfig.target}
              requirements={photoConfig.requirements}
              photos={photoConfig.photos}
            />
          )}
          {saving && <span className="text-xs text-gray-400 ml-auto">Saving draft...</span>}
        </div>
      </form>
    </FormProvider>
  );
}
