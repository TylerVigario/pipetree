"use client";

import React from "react";
import { cn } from "@/lib/utils";
import { Trash2, ChevronUp, ChevronDown, ScanLine } from "lucide-react";
import {
  MainlineInspectionSummary,
  LateralInspectionSummary,
  BranchInspectionSummary,
  CustomerAccessSummary,
  MainlineJettingRequestSummary,
  LateralJettingRequestSummary,
  BranchJettingRequestSummary,
  MainlineJettingSummary,
  LateralJettingSummary,
  BranchJettingSummary,
  LateralCleaningSummary,
  BranchCleaningSummary,
  LateralCleanoutRequestSummary,
  BranchCleanoutRequestSummary,
  LateralCleanoutInstallSummary,
  BranchCleanoutInstallSummary,
  TrafficControlRequestSummary,
  RepairRequestSummary,
  NoteSummary,
  AddressNoteSummary,
} from "./entry-summary";
import {
  MainlineInspectionDetail,
  LateralInspectionDetail,
  BranchInspectionDetail,
  CustomerAccessDetail,
  MainlineJettingRequestDetail,
  LateralJettingRequestDetail,
  BranchJettingRequestDetail,
  MainlineJettingDetail,
  LateralJettingDetail,
  BranchJettingDetail,
  LateralCleaningDetail,
  BranchCleaningDetail,
  LateralCleanoutRequestDetail,
  BranchCleanoutRequestDetail,
  LateralCleanoutInstallDetail,
  BranchCleanoutInstallDetail,
  TrafficControlRequestDetail,
  RepairRequestDetail,
  NoteDetail,
  AddressNoteDetail,
} from "./entry-detail";
import { EntryForm, type EntryFormState, type SavedEntryPayload } from "./entry-form";
import { EntryAttachments } from "./entry-attachments";
import { noteToFormInitial } from "./entries/note";
import { lateralInspectionToFormInitial } from "./entries/lateral-inspection";
import { branchInspectionToFormInitial } from "./entries/branch-inspection";
import { mainlineInspectionToFormInitial } from "./entries/mainline-inspection";
import { lateralJettingToFormInitial } from "./entries/lateral-jetting";
import { branchJettingToFormInitial } from "./entries/branch-jetting";
import { mainlineJettingToFormInitial } from "./entries/mainline-jetting";
import { lateralCleaningToFormInitial } from "./entries/lateral-cleaning";
import { branchCleaningToFormInitial } from "./entries/branch-cleaning";
import { lateralCleanoutInstallToFormInitial } from "./entries/lateral-cleanout-install";
import { branchCleanoutInstallToFormInitial } from "./entries/branch-cleanout-install";
import { lateralJettingRequestToFormInitial } from "./entries/lateral-jetting-request";
import { branchJettingRequestToFormInitial } from "./entries/branch-jetting-request";
import { mainlineJettingRequestToFormInitial } from "./entries/mainline-jetting-request";
import { lateralCleanoutRequestToFormInitial } from "./entries/lateral-cleanout-request";
import { branchCleanoutRequestToFormInitial } from "./entries/branch-cleanout-request";
import { customerAccessToFormInitial } from "./entries/customer-access";
import { trafficControlRequestToFormInitial } from "./entries/traffic-control-request";
import { repairRequestToFormInitial } from "./entries/repair-request";
import { addressNoteToFormInitial } from "./entries/address-note";
import type { LoadedEntry } from "@/lib/submissions/entries/load";
import {
  AttachmentCategory,
  type EntryType,
  EntryTypeLabel,
  ResultCode,
  TapObligationLevel,
  type FileType,
} from "@/lib/enum-metadata";
import { type SiblingAccessPointId } from "./submission-helpers";
import { useSubmissionDispatch, useSubmissionState } from "@/lib/submissions/editor-store";

interface RenderEntryRowArgs {
  entry: LoadedEntry;
  idx: number;
  /** Disables the move-down button on the last row. Replaces the
   *  earlier `entries: LoadedEntry[]` prop, which churned identity
   *  on every poll and defeated `React.memo` even when nothing about
   *  the row had changed. */
  isLast: boolean;
  editable: boolean;
  categoryRequirementsByEntryType: Partial<
    Record<
      EntryType,
      {
        category: AttachmentCategory;
        required: boolean;
        minCount: number;
        sortOrder: number;
        allowedFileTypes: readonly FileType[];
      }[]
    >
  >;
  submissionId: number;
  projectLocation: { lat: number; lng: number; radius?: number } | null;
  projectId: number;
  /** Operating zone (IANA name). Used to format stored instants back to the
   *  operator's wall-clock for the customer-access read view + edit-form
   *  hydration — the client doesn't own the zone, so it's passed in. */
  timeZone: string;
  siblingAccessPointIds: SiblingAccessPointId[];
  draftSaving: boolean;
  /** True for ~2.5s after this entry first appeared via polling.
   *  Drives the row-glow animation that signals an additive change
   *  from another device. */
  recentlyArrived: boolean;
  // Callbacks below accept `void | Promise<void>` so the parent can
  // pass its `useCallback`-stable async handlers directly without
  // wrapping them in fresh arrow functions every render — that
  // breaks `React.memo`'s shallow prop comparison.
  moveEntry: (id: number, direction: "up" | "down") => void | Promise<void>;
  setPendingDeleteId: (id: number) => void;
  updateEntry: (
    id: number,
    payload: SavedEntryPayload,
    baselinePayload: SavedEntryPayload | null,
    entryType: EntryType,
  ) => void | Promise<void>;
  startLateralFromTap: (tap: {
    address: {
      propertyId: number | null;
      houseNumber: string;
      streetName: string;
      placeId: string | null;
      latitude: number;
      longitude: number;
    };
    building: string | null;
    lateralId: string;
  }) => void | Promise<void>;
  startBranchInspection: (tap: {
    address: {
      propertyId: number | null;
      houseNumber: string;
      streetName: string;
      placeId: string | null;
      latitude: number;
      longitude: number;
    };
    building: string | null;
    lateralId: string;
    branchId: string;
  }) => void | Promise<void>;
}

function EntryRowImpl(args: RenderEntryRowArgs) {
  const {
    entry,
    idx,
    isLast,
    editable,
    categoryRequirementsByEntryType,
    submissionId,
    projectLocation,
    projectId,
    timeZone,
    siblingAccessPointIds,
    draftSaving,
    recentlyArrived,
    moveEntry,
    setPendingDeleteId,
    updateEntry,
    startLateralFromTap,
    startBranchInspection,
  } = args;

  const entryId = entry.entry.id;
  const entryType = entry.entry.entryType;

  // Edit-session lives in the store. Subscribing to the per-row
  // boolean (`am I the one open for edit?`) rather than threading a
  // shared `editingId` prop means only the two rows whose boolean
  // flips on an open/close re-render — the rest stay memoized.
  const dispatch = useSubmissionDispatch();
  const isEditing = useSubmissionState((s) => s.editingEntryId === entryId);
  const openEdit = () => dispatch({ type: "entryEditOpened", entryId });
  const closeEdit = () => dispatch({ type: "entryEditClosed" });
  const photoReqs = categoryRequirementsByEntryType[entryType] ?? [];
  const photoList = entry.entry.attachments;
  const photoReqsMapped = photoReqs.map((r) => ({
    category: r.category,
    required: r.required,
    minCount: r.minCount,
    sortOrder: r.sortOrder,
    allowedFileTypes: r.allowedFileTypes,
  }));

  if (isEditing) {
    const isViewOnly = !editable;
    if (isViewOnly) {
      const detailPhotos = entry.entry.attachments;
      const onClose = closeEdit;
      // Consumer-side narrow: one switch, one per-kind typed
      // component. Each component takes `LoadedEntryByKind<"…">`.
      switch (entry.kind) {
        case "mainlineInspection":
          return (
            <MainlineInspectionDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "lateralInspection":
          return (
            <LateralInspectionDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "branchInspection":
          return (
            <BranchInspectionDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "customerAccess":
          return (
            <CustomerAccessDetail
              key={entryId}
              entry={entry}
              timeZone={timeZone}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "mainlineJettingRequest":
          return (
            <MainlineJettingRequestDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "lateralJettingRequest":
          return (
            <LateralJettingRequestDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "branchJettingRequest":
          return (
            <BranchJettingRequestDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "mainlineJetting":
          return (
            <MainlineJettingDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "lateralJetting":
          return (
            <LateralJettingDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "branchJetting":
          return (
            <BranchJettingDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "lateralCleaning":
          return (
            <LateralCleaningDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "branchCleaning":
          return (
            <BranchCleaningDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "lateralCleanoutRequest":
          return (
            <LateralCleanoutRequestDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "branchCleanoutRequest":
          return (
            <BranchCleanoutRequestDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "lateralCleanoutInstall":
          return (
            <LateralCleanoutInstallDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "branchCleanoutInstall":
          return (
            <BranchCleanoutInstallDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "trafficControlRequest":
          return (
            <TrafficControlRequestDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "repairRequest":
          return (
            <RepairRequestDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
        case "note":
          return <NoteDetail key={entryId} entry={entry} onClose={onClose} photos={detailPhotos} />;
        case "addressNote":
          return (
            <AddressNoteDetail
              key={entryId}
              entry={entry}
              onClose={onClose}
              photos={detailPhotos}
            />
          );
      }
    }

    // Edit mode — consumer narrows on kind and constructs the typed
    // `<Type>FormState` directly. One switch per case, each building
    // its matching form-state shape. No union-accessor helper.
    let initial: EntryFormState;
    switch (entry.kind) {
      case "mainlineInspection":
        initial = mainlineInspectionToFormInitial(entry);
        break;
      case "lateralInspection":
        initial = lateralInspectionToFormInitial(entry);
        break;
      case "branchInspection":
        initial = branchInspectionToFormInitial(entry);
        break;
      case "customerAccess":
        initial = customerAccessToFormInitial(entry, timeZone);
        break;
      case "mainlineJettingRequest":
        initial = mainlineJettingRequestToFormInitial(entry);
        break;
      case "lateralJettingRequest":
        initial = lateralJettingRequestToFormInitial(entry);
        break;
      case "branchJettingRequest":
        initial = branchJettingRequestToFormInitial(entry);
        break;
      case "mainlineJetting":
        initial = mainlineJettingToFormInitial(entry);
        break;
      case "lateralJetting":
        initial = lateralJettingToFormInitial(entry);
        break;
      case "branchJetting":
        initial = branchJettingToFormInitial(entry);
        break;
      case "lateralCleaning":
        initial = lateralCleaningToFormInitial(entry);
        break;
      case "branchCleaning":
        initial = branchCleaningToFormInitial(entry);
        break;
      case "lateralCleanoutRequest":
        initial = lateralCleanoutRequestToFormInitial(entry);
        break;
      case "branchCleanoutRequest":
        initial = branchCleanoutRequestToFormInitial(entry);
        break;
      case "lateralCleanoutInstall":
        initial = lateralCleanoutInstallToFormInitial(entry);
        break;
      case "branchCleanoutInstall":
        initial = branchCleanoutInstallToFormInitial(entry);
        break;
      case "trafficControlRequest":
        initial = trafficControlRequestToFormInitial(entry);
        break;
      case "repairRequest":
        initial = repairRequestToFormInitial(entry);
        break;
      case "note":
        initial = noteToFormInitial(entry);
        break;
      case "addressNote":
        initial = addressNoteToFormInitial(entry);
        break;
    }
    return (
      <div key={entryId} className="rounded-lg border p-4 border-blue-200 bg-blue-50">
        <div className="mb-2 flex items-center justify-between text-sm font-medium text-blue-700">
          <span>{EntryTypeLabel[entryType]}</span>
        </div>
        <EntryForm
          key={`edit-${entryId}`}
          initial={initial}
          onSubmit={(payload, baselinePayload) =>
            void updateEntry(entryId, payload, baselinePayload, entryType)
          }
          onCancel={closeEdit}
          saving={draftSaving}
          submitLabel="Save"
          projectLocation={projectLocation}
          projectId={projectId}
          siblingAccessPointIds={siblingAccessPointIds}
          photoConfig={{
            target: { kind: "entry" as const, entryId, submissionId },
            requirements: photoReqsMapped,
            photos: photoList,
          }}
        />
      </div>
    );
  }

  // Collapsed row — consumer-side narrowing, one inline switch per
  // extraction. Only inspection kinds carry resultCode/isContinuation/
  // visualOnly; every other kind falls through to the default.
  let resultCode: ResultCode | null = null;
  let isContinuation = false;
  let visualOnly = false;
  switch (entry.kind) {
    case "mainlineInspection":
    case "lateralInspection":
    case "branchInspection":
      resultCode = entry.resultCode;
      isContinuation = entry.isContinuation;
      visualOnly = entry.visualOnly;
      break;
    case "mainlineJetting":
    case "lateralJetting":
    case "branchJetting":
    case "lateralCleaning":
    case "branchCleaning":
      resultCode = entry.resultCode;
      break;
  }
  const resultBorderColor =
    resultCode === ResultCode.success
      ? "border-l-green-500"
      : resultCode === ResultCode.questionable
        ? "border-l-yellow-500"
        : resultCode === ResultCode.unsuccessful
          ? "border-l-red-500"
          : "";
  const entryTimestamp = new Date(entry.entry.updatedAt).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  });

  // Only mainline inspections have mainline-style taps. Branch-taps
  // (sub-branches discovered during an inspection) appear on both
  // lateral and branch inspections — per docs/pipe-tree, sub-branches
  // of a branch are recorded as taps on the branch entry.
  const mainlineTaps = entry.kind === "mainlineInspection" ? entry.entry.mainlineTaps : [];
  const branchTaps =
    entry.kind === "lateralInspection" || entry.kind === "branchInspection"
      ? entry.entry.branchTaps
      : [];

  const entryPipeSystem =
    entry.kind === "mainlineInspection" ||
    entry.kind === "lateralInspection" ||
    entry.kind === "branchInspection"
      ? entry.pipeSystem
      : null;

  return (
    <div key={entryId} className="space-y-0">
      <div
        className={`flex items-center gap-2 rounded-lg border px-3 sm:px-4 py-2.5 border-gray-200 bg-white border-l-4 ${resultBorderColor}${
          recentlyArrived ? " animate-in fade-in zoom-in-95 duration-300 ring-2 ring-blue-300" : ""
        }`}
      >
        <button
          type="button"
          onClick={openEdit}
          className={`flex-1 text-left min-w-0 ${!editable ? "cursor-default" : ""}`}
        >
          <div className="flex items-center gap-1.5 flex-wrap text-xs font-medium text-gray-500">
            <span>{EntryTypeLabel[entryType]}</span>
            {isContinuation && <span className="text-purple-600 text-[10px]">↩ Continuation</span>}
            {visualOnly && (
              <span
                className="inline-flex items-center rounded bg-amber-100 text-amber-700 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide"
                title="Surface-only inspection — no crawler or push camera was run. Distance measured (walk wheel); result and access points are operator judgment."
              >
                VISUAL
              </span>
            )}
            <span className="text-gray-300 hidden sm:inline">·</span>
            <span className="text-gray-400 font-normal text-[11px]">Saved {entryTimestamp}</span>
          </div>
          <div className="mt-1 text-sm text-gray-900 truncate">
            {(() => {
              switch (entry.kind) {
                case "mainlineInspection":
                  return <MainlineInspectionSummary entry={entry} />;
                case "lateralInspection":
                  return <LateralInspectionSummary entry={entry} />;
                case "branchInspection":
                  return <BranchInspectionSummary entry={entry} />;
                case "customerAccess":
                  return <CustomerAccessSummary entry={entry} timeZone={timeZone} />;
                case "mainlineJettingRequest":
                  return <MainlineJettingRequestSummary entry={entry} />;
                case "lateralJettingRequest":
                  return <LateralJettingRequestSummary entry={entry} />;
                case "branchJettingRequest":
                  return <BranchJettingRequestSummary entry={entry} />;
                case "mainlineJetting":
                  return <MainlineJettingSummary entry={entry} />;
                case "lateralJetting":
                  return <LateralJettingSummary entry={entry} />;
                case "branchJetting":
                  return <BranchJettingSummary entry={entry} />;
                case "lateralCleaning":
                  return <LateralCleaningSummary entry={entry} />;
                case "branchCleaning":
                  return <BranchCleaningSummary entry={entry} />;
                case "lateralCleanoutRequest":
                  return <LateralCleanoutRequestSummary entry={entry} />;
                case "branchCleanoutRequest":
                  return <BranchCleanoutRequestSummary entry={entry} />;
                case "lateralCleanoutInstall":
                  return <LateralCleanoutInstallSummary entry={entry} />;
                case "branchCleanoutInstall":
                  return <BranchCleanoutInstallSummary entry={entry} />;
                case "trafficControlRequest":
                  return <TrafficControlRequestSummary entry={entry} />;
                case "repairRequest":
                  return <RepairRequestSummary entry={entry} />;
                case "note":
                  return <NoteSummary entry={entry} />;
                case "addressNote":
                  return <AddressNoteSummary entry={entry} />;
              }
            })()}
          </div>
        </button>

        <div className="flex items-center gap-1 shrink-0">
          <EntryAttachments
            target={{ kind: "entry", entryId, submissionId }}
            requirements={photoReqsMapped}
            photos={photoList}
            editable={editable}
          />
        </div>

        {editable && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void moveEntry(entryId, "up")}
              disabled={idx === 0}
              className="hidden sm:block p-1 text-gray-400 hover:text-gray-600 disabled:opacity-30"
            >
              <ChevronUp className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void moveEntry(entryId, "down")}
              disabled={isLast}
              className="hidden sm:block p-1 text-gray-400 hover:text-gray-600 disabled:opacity-30"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setPendingDeleteId(entryId)}
              className="p-1.5 text-gray-400 hover:text-red-600"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {/* Mainline inspection taps */}
      {mainlineTaps.length > 0 && entryPipeSystem !== null && (
        <div className="ml-6 border-l-2 border-gray-200 pl-3 space-y-1 py-1">
          {mainlineTaps.map((tap) => (
            <div
              key={tap.id}
              className={cn(
                "flex items-center gap-2 text-sm py-0.5 pr-6",
                tap.obligationLevel === TapObligationLevel.nr
                  ? "text-gray-400"
                  : tap.obligationLevel === TapObligationLevel.pl
                    ? "text-amber-700"
                    : "text-gray-600",
              )}
            >
              <span className="font-medium">
                {tap.property.houseNumber} {tap.property.streetName}
              </span>
              <span className="text-xs text-gray-400">{tap.lateralId}</span>
              <span className="text-gray-400">@ {tap.location}ft</span>
              {tap.obligationLevel === TapObligationLevel.pl && (
                <span className="text-[10px] font-semibold px-1 py-0.5 rounded bg-amber-50 text-amber-600 border border-amber-200">
                  PL
                </span>
              )}
              {tap.obligationLevel === TapObligationLevel.nr && (
                <span className="text-[10px] font-semibold px-1 py-0.5 rounded bg-gray-100 text-gray-400 border border-gray-200">
                  NR
                </span>
              )}
              {editable && tap.obligationLevel !== TapObligationLevel.nr && (
                <button
                  type="button"
                  onClick={() =>
                    void startLateralFromTap({
                      address: {
                        propertyId: tap.property.id,
                        houseNumber: tap.property.houseNumber,
                        streetName: tap.property.streetName,
                        placeId: tap.property.placeId,
                        latitude: tap.property.latitude,
                        longitude: tap.property.longitude,
                      },
                      building: tap.building,
                      lateralId: tap.lateralId,
                    })
                  }
                  className="inline-flex items-center gap-1 text-xs text-[#1e3a5f] hover:underline"
                >
                  <ScanLine className="h-3 w-3" />
                  Inspect
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Lateral + branch inspection sub-branches */}
      {branchTaps.length > 0 &&
        (entry.kind === "lateralInspection" || entry.kind === "branchInspection") &&
        entryPipeSystem !== null && (
          <div className="ml-6 border-l-2 border-gray-200 pl-3 space-y-1 py-1">
            {branchTaps.map((branch) => (
              <div
                key={branch.id}
                className="flex items-center gap-2 text-sm text-gray-600 py-0.5 pr-6"
              >
                {branch.property.houseNumber && branch.property.streetName && (
                  <span className="font-medium">
                    {branch.property.houseNumber} {branch.property.streetName}
                    {branch.building ? ` (${branch.building})` : ""}
                  </span>
                )}
                <span className="text-xs text-gray-400">{branch.branchId}</span>
                <span className="text-gray-400">@ {branch.location}ft</span>
                {editable && branch.branchId && (
                  <button
                    type="button"
                    onClick={() =>
                      void startBranchInspection({
                        address: {
                          propertyId: branch.property.id || entry.property.id,
                          houseNumber: branch.property.houseNumber || entry.property.houseNumber,
                          streetName: branch.property.streetName || entry.property.streetName,
                          placeId: branch.property.placeId ?? entry.property.placeId,
                          latitude: branch.property.latitude || entry.property.latitude,
                          longitude: branch.property.longitude || entry.property.longitude,
                        },
                        building: branch.building ?? entry.building,
                        lateralId: entry.lateralId,
                        branchId: branch.branchId,
                      })
                    }
                    className="inline-flex items-center gap-1 text-xs text-[#1e3a5f] hover:underline"
                  >
                    <ScanLine className="h-3 w-3" />
                    Inspect
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
    </div>
  );
}

/** Memoized to skip re-renders triggered by orthogonal parent state
 *  changes (toast, modal, polling that didn't touch this row). With
 *  the props now passed as stable `useCallback` references and the
 *  per-row `isLast` boolean, default shallow equality suffices. */
export const EntryRow = React.memo(EntryRowImpl);
