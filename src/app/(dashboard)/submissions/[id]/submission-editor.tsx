"use client";

/**
 * Submission editor — orchestrator for the operator's in-field entry
 * flow.
 *
 * Post-CTI (entry-storage.md), every entry row is a typed shape. The
 * editor mounts a single per-kind `EntryForm` variant (entry-form.tsx)
 * whose state is the matching `<Type>Input`; saves hit the typed POST
 * /api/submissions/{id}/<type> (or PATCH for edits). A numeric-id map
 * (`URL_BY_ENTRY_TYPE`) bridges the `LoadedEntry.entryType` coming
 * from the server list to the right REST path. That map is a data
 * lookup; behavioral pipe-type branching is gone.
 *
 * Draft lifecycle:
 *   - POST /drafts creates a draft keyed by `entryType`. `data` is
 *     the typed form-state jsonb blob.
 *   - Auto-save is debounced wholesale PATCH /drafts/{id} with the
 *     typed form state as the blob.
 *   - Finalize POSTs the typed endpoint with `fromDraftId`; the
 *     server deletes the draft atomically.
 *
 * Multi-device editing:
 *   - Change stream at /api/realtime/submissions/{id} (SSE) pushes
 *     `{kind:"delta"}` events; the client then fetches
 *     /changes?since=… for authoritative data. 10s polling is the
 *     fallback when SSE is down. In-place merge preserves the
 *     actively-edited entry/draft by id.
 *   - Draft auto-save currently wholesale-replaces (no per-field
 *     conflict detection yet — matches the new `patchDraftSchema`).
 *     Conflict modal stays wired for submission-level header edits
 *     (date, projectId, truckId, userId) which still use the flat
 *     `patches.ts` shape.
 *   - Entry PATCH conflict detection on nested paths is deferred per
 *     docs/entry/multi-device-editing.md; entry edits currently
 *     wholesale-replace via typed PATCH.
 */

import { useState, useCallback, useRef, useEffect, useMemo } from "react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { Plus, Trash2, ChevronRight, X, Send } from "lucide-react";
import { kindFromEntryType } from "@/lib/submissions/entries/format";
import { buildPatches, type FieldConflict, type Patches } from "@/lib/submissions/patches";
import { useStore } from "zustand";
import {
  createSubmissionStore,
  SubmissionStoreContext,
  type ActiveConflict,
  type SubmissionState,
} from "@/lib/submissions/editor-store";
import {
  persistRemoteEntryIds,
  readPersistedRemoteEntryIds,
} from "@/lib/submissions/editor-store/remote-provenance";
import { useChangeStream } from "./use-change-stream";
import { useDraftEntryForm } from "./use-draft-entry-form";
import { flattenPayloadToBucketed } from "@/lib/submissions/entry-patches";
import { ConflictModal, type ConflictPick } from "./conflict-modal";
import { EntryPickerModal } from "./entry-picker-modal";
import {
  applyCarryforward,
  deriveSiblingAccessPointIds,
  payloadWireBody,
} from "./submission-helpers";
import { EntryRow } from "./entry-row";
import type { LoadedEntry } from "@/lib/submissions/entries/load";

import type { AttachmentCategory, FileType } from "@/lib/enum-metadata";
import {
  AccessPointType,
  EntryType,
  EntryTypeLabel,
  ResultCode,
  SubmissionStatus,
} from "@/lib/enum-metadata";
import { ConfirmModal } from "@/components/ui/modal";
import {
  EntryForm,
  getEntryDefaults,
  KIND_BY_ENTRY_TYPE,
  type EntryFormState,
  type SavedEntryPayload,
} from "./entry-form";
import { AttachmentsStep, hasRequiredMap, type SubmissionAttachment } from "./attachments-step";
import { SubmissionHistory, type SubmissionHistoryEvent } from "./submission-history";
import {
  ProjectPropertyCacheProvider,
  type CachedProperty,
} from "@/lib/properties/project-property-cache";
import type { AuditLookups } from "@/lib/audit/format-event";

/** Every Property referenced by the loaded entries + their taps. Fed to the
 *  project-property cache as its *live* source (the change-stream keeps these
 *  current), so propertyId-only form state resolves address display from data
 *  the editor already holds — no dependency on the `/properties` fetch, and DB
 *  corrections reflow as the change-stream delivers them. */
function collectEntryProperties(entries: LoadedEntry[]): CachedProperty[] {
  const out: CachedProperty[] = [];
  for (const e of entries) {
    if ("property" in e && e.property) out.push(e.property);
    if (e.kind === "mainlineInspection") for (const t of e.entry.mainlineTaps) out.push(t.property);
    if (e.kind === "lateralInspection" || e.kind === "branchInspection") {
      for (const t of e.entry.branchTaps) out.push(t.property);
    }
  }
  return out;
}

// ============================================================================
// Prop + draft types
// ============================================================================

// `DraftEntry` lives in `src/lib/submissions/draft-types.ts` so the
// editor store can import it without a circular dep. Re-exported here
// for back-compat with anything that imports the type from this file.
export type { DraftEntry } from "@/lib/submissions/draft-types";
import type { DraftEntry } from "@/lib/submissions/draft-types";

export interface SubmissionMetrics {
  mainlineFt: number;
  sewerFt: number;
  stormFt: number;
  lateralCount: number;
  branchCount: number;
  lateralOnlyFt: number;
  branchFt: number;
  lateralTotalFt: number;
}

interface SubmissionEditorProps {
  submissionId: number;
  status: SubmissionStatus;
  initialEntries: LoadedEntry[];
  initialDrafts: DraftEntry[];
  initialFiles: SubmissionAttachment[];
  /** Allowed file types per submission-scope category (`["image", "pdf"]`
   *  etc.). Drives the AttachmentsStep browse input's `accept` so it's
   *  derived from the schema instead of hardcoded. */
  submissionCategoryAllowedFileTypes: Partial<Record<AttachmentCategory, readonly FileType[]>>;
  notes: string | null;
  /** Read live for entry creation (access-point / pipe-id scoping).
   *  The editable project lives in SubmissionSettings; this prop is
   *  refreshed via router.refresh() after a settings save. */
  initialProjectId: number;
  /** Server render time (ISO), captured before the page's data loads.
   *  Seeds the change-stream's `since` cursor so the first /changes
   *  fetch is anchored to the server clock the endpoint also uses — not
   *  the client clock at mount, which under skew could skip the
   *  SSR→mount window. See `docs/entry/multi-device-editing.md`. */
  initialChangesSince: string;
  /** Operating zone (IANA name). Threaded to EntryRow so the customer-access
   *  read view + edit form render stored instants in the operator's zone — the
   *  client doesn't own the zone. */
  timeZone: string;
  locked: boolean;
  projectLocation: { lat: number; lng: number; radius?: number } | null;
  metrics: SubmissionMetrics;
  history?: SubmissionHistoryEvent[];
  historyLookups?: AuditLookups;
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
}

// ============================================================================
// URL map — one entry per typed endpoint
// ============================================================================

/** Maps numeric `entryType` → kebab-case plural path segment. This
 *  is a data lookup — no behavioral pipe-type branching. The form
 *  component knows its own kind and the orchestrator consults this
 *  map exactly once per save to pick the typed POST/PATCH URL. */
const URL_BY_ENTRY_TYPE: Record<EntryType, string> = {
  [EntryType.mainline_inspection]: "mainline-inspections",
  [EntryType.lateral_inspection]: "lateral-inspections",
  [EntryType.branch_inspection]: "branch-inspections",
  [EntryType.customer_access]: "customer-accesses",
  [EntryType.mainline_jetting_request]: "mainline-jetting-requests",
  [EntryType.lateral_jetting_request]: "lateral-jetting-requests",
  [EntryType.branch_jetting_request]: "branch-jetting-requests",
  [EntryType.mainline_jetting]: "mainline-jettings",
  [EntryType.lateral_jetting]: "lateral-jettings",
  [EntryType.branch_jetting]: "branch-jettings",
  [EntryType.lateral_cleaning]: "lateral-cleanings",
  [EntryType.branch_cleaning]: "branch-cleanings",
  [EntryType.lateral_cleanout_request]: "lateral-cleanout-requests",
  [EntryType.branch_cleanout_request]: "branch-cleanout-requests",
  [EntryType.lateral_cleanout_install]: "lateral-cleanout-installs",
  [EntryType.branch_cleanout_install]: "branch-cleanout-installs",
  [EntryType.traffic_control_request]: "traffic-control-requests",
  [EntryType.repair_request]: "repair-requests",
  [EntryType.note]: "notes",
  [EntryType.address_note]: "address-notes",
};

// ============================================================================
// Helpers
// ============================================================================

/** UTC HH:MM from a Date/ISO string. Pure date formatter. */
/** Surface a Problem-Details API error in human-readable form, with
 *  field paths when the backend returned per-field validation errors.
 *  "lateralInspection.lateralId: Too small..." beats a bare
 *  "Too small...". */
function formatApiError(body: unknown, fallback: string): string {
  if (body && typeof body === "object") {
    const b = body as { detail?: unknown; errors?: unknown };
    const errs = Array.isArray(b.errors) ? b.errors : [];
    if (errs.length > 0) {
      return errs
        .map((e) => {
          const ee = e as { field?: unknown; message?: unknown };
          const field = typeof ee.field === "string" ? ee.field : "(?)";
          const message = typeof ee.message === "string" ? ee.message : "invalid";
          return `${field}: ${message}`;
        })
        .join("; ");
    }
    if (typeof b.detail === "string" && b.detail.length > 0) return b.detail;
  }
  return fallback;
}

// ============================================================================
// Editor component
// ============================================================================

export function SubmissionEditor({
  submissionId,
  status,
  initialEntries,
  initialDrafts,
  initialFiles,
  submissionCategoryAllowedFileTypes,
  initialProjectId,
  initialChangesSince,
  timeZone,
  locked,
  projectLocation,
  metrics,
  history,
  historyLookups,
  categoryRequirementsByEntryType,
}: SubmissionEditorProps) {
  const router = useRouter();

  // Editor store. Per-instance — created once on mount and never
  // replaced, so children see a stable identity through the
  // `SubmissionStoreContext`. It is the single source of truth for all
  // entry-side state (entries, drafts, attachments, step,
  // activeConflict, transport, …): the component reads via `useStore`
  // selectors and every mutation dispatches to it, and the hooks
  // (useChangeStream / useDraftEntryForm) dispatch directly — no parent
  // mirrors, no bridges. See `docs/architecture/submission-editor-state.md`.
  const [store] = useState(() => {
    const initial: SubmissionState = {
      entries: initialEntries,
      drafts: initialDrafts,
      attachments: initialFiles,
      step: "entries",
      editingEntryId: null,
      draftEntryId: null,
      addingType: null,
      addingInitial: null,
      addingFormVersion: 0,
      transportStatus: "paused",
      lastChangesSince: initialChangesSince,
      recentlyArrivedEntryIds: new Set<number>(),
      // Carryforward provenance — survives same-tab reloads via
      // sessionStorage; a fresh tab/device starts empty (see
      // remote-provenance.ts for the semantics).
      remoteEntryIds: readPersistedRemoteEntryIds(submissionId),
      seenEntryIds: new Set<number>(initialEntries.map((e) => e.entry.id)),
      arrivalToast: null,
      activeConflict: null,
      error: null,
      pendingDeletions: {
        entries: new Set<number>(),
        drafts: new Set<number>(),
        attachments: new Set<number>(),
      },
    };
    return createSubmissionStore(initial);
  });

  const step = useStore(store, (s) => s.step);
  const setStep = useCallback(
    (next: "entries" | "attachments" | "history") =>
      store.getState().dispatch({ type: "stepChanged", step: next }),
    [store],
  );
  const [overviewExpanded, setOverviewExpanded] = useState(false);
  // `entries`, `drafts`, and `logFiles` (submission-scope
  // attachments) all live in the editor store now — read via
  // Zustand's `useStore(store, selector)` against the local
  // store ref. The `useSubmissionState` context-bound hook can't
  // run in this component's own body (the
  // `SubmissionStoreContext.Provider` is in our return JSX, not
  // above us in the tree), so we use the vanilla `useStore`
  // here. Children continue to use `useSubmissionState` because
  // they're under the Provider.
  //
  // No setters: every consumer that mutates these (entry-photos,
  // attachments-step, the save / finalize / discard paths) now
  // dispatches directly to the store, and `useChangeStream`
  // dispatches `changesMerged` for peer-device changes.
  const entries = useStore(store, (s) => s.entries);
  const drafts = useStore(store, (s) => s.drafts);
  const logFiles = useStore(store, (s) => s.attachments);
  const remoteEntryIds = useStore(store, (s) => s.remoteEntryIds);

  // Persist the carryforward provenance ledger across same-tab
  // reloads. Identity check is enough — the reducer only
  // replaces the set when it actually changes.
  useEffect(() => {
    return store.subscribe((s, prev) => {
      if (s.remoteEntryIds !== prev.remoteEntryIds) {
        persistRemoteEntryIds(submissionId, s.remoteEntryIds);
      }
    });
  }, [store, submissionId]);

  // Live property source for the project-property cache — the entries' (+ taps')
  // properties the store already holds, kept current by the change-stream.
  const liveProperties = useMemo(() => collectEntryProperties(entries), [entries]);

  // ── Additive-change UX cues — all owned by the editor store ─────
  /** Entry ids the operator has acknowledged by being on the entries
   *  tab. Anything not in this set, while step !== "entries", drives
   *  the badge count. Reset via `entriesTabSeen`. */
  const seenEntryIds = useStore(store, (s) => s.seenEntryIds);
  /** Entry ids that landed via polling within the last few seconds.
   *  Drives the row glow animation; cleared in bulk by the 2.5s
   *  drain timer below. */
  const recentlyArrived = useStore(store, (s) => s.recentlyArrivedEntryIds);
  /** One-shot toast queued by the visibility-change refresh. Cleared
   *  by its own timer ~3s after it shows. */
  const arrivalToast = useStore(store, (s) => s.arrivalToast);
  /** True after `visibilitychange → visible` fires; consumed by the
   *  next poll completion. Lets us distinguish "background catch-up
   *  after the user came back" from a routine 10s tick. */
  const visibilityRefetchPendingRef = useRef(false);

  const siblingAccessPointIds = useMemo(() => deriveSiblingAccessPointIds(entries), [entries]);

  // Adding-entry state. When `addingType` is set, the EntryForm
  // variant for that entryType renders below the list. Owned by the
  // editor store; mutations go through `draftEditOpened` /
  // `draftEditClosed` / `addingStateSet` actions.
  const addingType = useStore(store, (s) => s.addingType);
  const addingInitial = useStore(store, (s) => s.addingInitial);
  /** Bumped when something outside the form needs to overwrite the
   *  EntryForm's internal `useState(initial)` mid-session — the only
   *  such case today is conflict-modal resolution, where the operator's
   *  per-field "mine"/"theirs" picks must replace whatever the form's
   *  internal state had. The EntryForm key includes this counter so a
   *  bump force-remounts the form with the new `addingInitial`. */
  const [addingFormVersion, setAddingFormVersion] = useState(0);

  // Edit-session is owned by the store (`editingEntryId` +
  // entryEditOpened/Closed). The editor only ever CLOSES the session —
  // add/cancel flows, draft finalize, and conflict resolution all land
  // here. Opening is the entry row's job, dispatched directly from the
  // row. No prop threading, no setter-shaped shim.
  const closeEntryEdit = useCallback(
    () => store.getState().dispatch({ type: "entryEditClosed" }),
    [store],
  );
  const draftEntryId = useStore(store, (s) => s.draftEntryId);
  const [showTypeSelector, setShowTypeSelector] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [pendingAction, setPendingAction] = useState<"submit" | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);
  const [pendingDiscardDraftId, setPendingDiscardDraftId] = useState<number | null>(null);
  const error = useStore(store, (s) => s.error);

  const activeConflict = useStore(store, (s) => s.activeConflict);
  const setActiveConflict = useCallback(
    (conflict: ActiveConflict | null) =>
      store
        .getState()
        .dispatch(conflict ? { type: "conflictRaised", conflict } : { type: "conflictResolved" }),
    [store],
  );

  const [submitEntryErrors, setSubmitEntryErrors] = useState<
    {
      entryId: number;
      label: string;
      missingCategories: { category: AttachmentCategory; categoryLabel: string }[];
    }[]
  >([]);
  const entryFormRef = useRef<HTMLDivElement>(null);

  // --------------------------------------------------------------------------
  // Polling — in-place merge of entries/drafts/files from other devices
  // --------------------------------------------------------------------------

  const transportStatus = useStore(store, (s) => s.transportStatus);

  // (`useChangeStream(...)` is invoked further down, after the
  // cancellation / baseline refs it consumes are declared. It owns
  // the SSE stream + polling fallback.)

  // Drain the recently-arrived set 2.5s after each new entry id
  // appears. Any subsequent additions extend the window — fine,
  // a single drain timer per change is enough; the glow just lasts
  // a hair longer when batches arrive together.
  useEffect(() => {
    if (recentlyArrived.size === 0) return;
    const timer = setTimeout(
      () => store.getState().dispatch({ type: "arrivalGlowsAllCleared" }),
      2500,
    );
    return () => clearTimeout(timer);
  }, [recentlyArrived, store]);

  // Auto-dismiss the visibility-refetch toast after 3s.
  useEffect(() => {
    if (arrivalToast === null) return;
    const timer = setTimeout(
      () => store.getState().dispatch({ type: "arrivalToastDismissed" }),
      3000,
    );
    return () => clearTimeout(timer);
  }, [arrivalToast, store]);

  /** Count of entries in the list that the operator hasn't yet
   *  acknowledged. Drives the badge — only meaningful when the
   *  entries tab is NOT active. On entries-tab click the seen set
   *  is flushed via `entriesTabSeen`; arrivals that land while the
   *  operator is already on the entries tab fold into the seen set
   *  via `changesMerged { markArrivalsAsSeen: true }` — either way the
   *  count collapses to 0. */
  const newEntryCount = useMemo(() => {
    if (step === "entries") return 0;
    let n = 0;
    for (const e of entries) {
      if (!seenEntryIds.has(e.entry.id)) n++;
    }
    return n;
  }, [step, entries, seenEntryIds]);

  // Draft auto-save lifecycle. Owns the debounce timer, the
  // per-draft baseline (last server-confirmed state), the
  // saving-in-flight ref + state, and the save/flush/cancel
  // methods. Also routes 409s to the conflict modal and 410s to
  // the finalized-elsewhere cleanup.
  const {
    flushDraftSaveTimer,
    cancelDraftSaveTimer,
    handleDraftSave,
    draftBaselineRef,
    draftSavingRef,
    draftSaving,
  } = useDraftEntryForm({
    submissionId,
    store,
    initialDrafts,
  });

  // --------------------------------------------------------------------------
  // Draft + entry lifecycle
  // --------------------------------------------------------------------------

  /** Create a draft row. `entryType` lives on the row itself; the
   *  initial typed form state goes into the jsonb `data` blob. */
  const createDraftEntry = useCallback(
    async (entryType: EntryType, initial: EntryFormState): Promise<DraftEntry | null> => {
      store.getState().dispatch({ type: "errorSet", message: null });
      try {
        const res = await fetch(`/api/submissions/${submissionId}/drafts`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ entryType, data: initial }),
        });
        if (!res.ok) {
          const body: unknown = await res.json().catch(() => null);
          store.getState().dispatch({
            type: "errorSet",
            message: formatApiError(body, "Failed to create draft entry"),
          });
          return null;
        }
        const draft = (await res.json()) as DraftEntry;
        // The store is the single source for `drafts`;
        // submission-editor's render reads via `useStore(store, …)`,
        // and child consumers read via `selectDraftAttachments` etc.
        store.getState().dispatch({ type: "draftCreated", draft });
        // Single dispatch sets draftEntryId + addingType + addingInitial
        // atomically. Callers no longer need a follow-up addingStateSet —
        // the new draft IS the active edit target with the picked type
        // and initial values.
        store.getState().dispatch({
          type: "draftEditOpened",
          draftId: draft.id,
          addingType: entryType,
          addingInitial: initial,
        });
        // Seed baseline from the server's confirmed initial blob so
        // the first auto-save's `from` values match server state.
        draftBaselineRef.current.set(draft.id, initial);
        return draft;
      } catch {
        store.getState().dispatch({ type: "errorSet", message: "Failed to create draft entry" });
        return null;
      }
    },
    [submissionId, store, draftBaselineRef],
  );

  // Sync transport. The hook owns the polling loop and dispatches
  // deltas straight to the editor store. Held-record id / step /
  // entries are read inside the hook via `store.getState()`, which
  // returns current values since the store is the single source.
  // Steps 7–8 swap snapshot poll → delta endpoint → SSE without
  // touching this call site.
  useChangeStream({
    submissionId,
    store,
    draftSavingRef,
    visibilityRefetchPendingRef,
    draftBaselineRef,
  });

  /** Finalize: POST to the typed endpoint with `fromDraftId`. */
  const finalizeEntry = useCallback(
    async (draftId: number, payload: SavedEntryPayload, entryType: EntryType) => {
      // Cancel any pending debounced auto-save for this draft. Both:
      // (a) clear the in-flight timer so it doesn't fire mid-save, AND
      // (b) blacklist the draftId so a setTimeout already on the
      //     macrotask queue (or a re-fired form effect with a new timer)
      //     doesn't PATCH the draft after the server cascade-deletes it
      //     inside the POST transaction → 404.
      cancelDraftSaveTimer();
      // Tombstone the draft for the in-flight window: suppresses merge
      // re-injection AND gates the auto-save hook from PATCHing a draft that's
      // being finalized. Cleared by the `deleted` channel on success (finalize
      // sets removedAt) or by `deletionSettled` on the failure paths below.
      store.getState().dispatch({ type: "deletionPending", scope: "drafts", id: draftId });
      store.getState().dispatch({ type: "errorSet", message: null });
      const url = URL_BY_ENTRY_TYPE[entryType];
      if (!url) {
        store.getState().dispatch({ type: "errorSet", message: "Unknown entry type" });
        return;
      }
      const body = { ...payloadWireBody(payload), fromDraftId: draftId };
      try {
        const res = await fetch(`/api/submissions/${submissionId}/${url}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (res.status === 410) {
          // Another device finalized this draft first. Drop the local
          // draft, surface a notice; the polling loop will pick up the
          // new entry on its next tick. We could navigate to / merge
          // the entry id here once we have a per-entry detail surface;
          // for now, keep the editor where it is and let the merge
          // handle visibility.
          const body410 = (await res.json().catch(() => null)) as {
            finalizedEntryId?: number | null;
          } | null;
          // `draftDiscarded` clears addingType / addingInitial /
          // draftEntryId when the discarded id was the held one.
          store.getState().dispatch({ type: "draftDiscarded", draftId });
          closeEntryEdit();
          store.getState().dispatch({
            type: "errorSet",
            message: body410?.finalizedEntryId
              ? `Another device already saved this entry (#${body410.finalizedEntryId}).`
              : "Another device already saved this entry.",
          });
          return;
        }
        if (!res.ok) {
          // Finalize failed — the draft still exists; un-suppress it so its
          // auto-save resumes and a merge won't keep it hidden.
          store.getState().dispatch({ type: "deletionSettled", scope: "drafts", id: draftId });
          const errBody: unknown = await res.json().catch(() => null);
          store.getState().dispatch({
            type: "errorSet",
            message: formatApiError(errBody, "Failed to save entry"),
          });
          return;
        }
        // Server returns the typed child row (matching <type>ReadInclude).
        // Wrap it as a LoadedEntry and dispatch `draftFinalized` —
        // the reducer drops the draft AND folds the new entry into
        // `state.entries` (with id-dedupe via `upsertById`) in one
        // step, so a single dispatch covers both sides.
        const child = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        const kind = kindFromEntryType(entryType);
        if (child && kind) {
          const optimistic = { kind, ...child } as unknown as LoadedEntry;
          store.getState().dispatch({ type: "draftFinalized", draftId, entry: optimistic });
        } else {
          // No child returned — still drop the draft locally.
          store.getState().dispatch({ type: "draftDiscarded", draftId });
        }
        // `draftFinalized` / `draftDiscarded` already cleared
        // addingType / addingInitial / draftEntryId in the reducer.
        closeEntryEdit();
        router.refresh();
      } catch {
        // Network failure — the draft still exists; un-suppress it.
        store.getState().dispatch({ type: "deletionSettled", scope: "drafts", id: draftId });
        store.getState().dispatch({ type: "errorSet", message: "Failed to save entry" });
      }
    },
    [submissionId, router, cancelDraftSaveTimer, store, closeEntryEdit],
  );

  const cancelDraftEntry = useCallback(
    async (draftId: number) => {
      // Tombstone first: suppresses merge re-injection + gates the auto-save
      // hook. Discard sets the draft's removedAt server-side, so the `deleted`
      // channel confirms + clears it. (Fire-and-forget DELETE — no rollback.)
      store.getState().dispatch({ type: "deletionPending", scope: "drafts", id: draftId });
      cancelDraftSaveTimer();
      // Close the form immediately — don't wait on the DELETE round
      // trip. The eventual `draftDiscarded` dispatch below removes
      // the draft from `state.drafts`; `draftEditClosed` here clears
      // the held-record fields right now.
      store.getState().dispatch({ type: "draftEditClosed" });
      try {
        await fetch(`/api/submissions/${submissionId}/drafts/${draftId}`, { method: "DELETE" });
      } catch {}
      store.getState().dispatch({ type: "draftDiscarded", draftId });
    },
    [submissionId, store, cancelDraftSaveTimer],
  );

  /** Non-draft direct create. Used only by the tap-driven start paths
   *  (startLateralFromTap / startBranchInspection), which prefer
   *  draft creation but fall through to direct if a draft POST fails. */
  const addEntry = useCallback(
    async (payload: SavedEntryPayload, entryType: EntryType) => {
      store.getState().dispatch({ type: "errorSet", message: null });
      const url = URL_BY_ENTRY_TYPE[entryType];
      if (!url) {
        store.getState().dispatch({ type: "errorSet", message: "Unknown entry type" });
        return;
      }
      const body = payloadWireBody(payload);
      try {
        const res = await fetch(`/api/submissions/${submissionId}/${url}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) {
          const errBody: unknown = await res.json().catch(() => null);
          store.getState().dispatch({
            type: "errorSet",
            message: formatApiError(errBody, "Failed to create entry"),
          });
          return;
        }
        // Optimistic insert from the response — same rationale as
        // finalizeEntry: avoid the polling-cycle gap. The reducer's
        // `entryEdited` upserts by id, so a polling-tick-then-this
        // race won't double-insert.
        const child = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        const kind = kindFromEntryType(entryType);
        if (child && kind) {
          const optimistic = { kind, ...child } as unknown as LoadedEntry;
          store.getState().dispatch({ type: "entryEdited", entry: optimistic });
        }
        store.getState().dispatch({ type: "draftEditClosed" });
        router.refresh();
      } catch {
        store.getState().dispatch({ type: "errorSet", message: "Failed to add entry" });
      }
    },
    [submissionId, router, store],
  );

  /** Edit existing entry — field-level optimistic-locked PATCH.
   *  Builds `{ patches: { "base.notes": {from,to}, "<kind>.field": {from,to} } }`
   *  by diffing the current payload against the form's initial baseline.
   *  409 → ConflictModal with source `"entry"`. See
   *  `docs/entry/multi-device-editing.md`. */
  const updateEntry = useCallback(
    async (
      entryId: number,
      payload: SavedEntryPayload,
      baselinePayload: SavedEntryPayload | null,
      entryType: EntryType,
    ) => {
      store.getState().dispatch({ type: "errorSet", message: null });
      const url = URL_BY_ENTRY_TYPE[entryType];
      if (!url) {
        store.getState().dispatch({ type: "errorSet", message: "Unknown entry type" });
        return;
      }
      if (baselinePayload === null) {
        // Edit mode always loads a fully-populated entry as `initial`,
        // so the form's strict `serialize` of `initial` shouldn't fail.
        // If it does, refuse to PATCH — sending `from: null` for every
        // field would race-clobber peer-device writes.
        store
          .getState()
          .dispatch({ type: "errorSet", message: "Could not build baseline for save" });
        return;
      }
      // Build flat bucket-prefixed snapshots of baseline + current,
      // then diff into patches. An empty diff means the user hit Save
      // with no changes — skip the round-trip.
      const baseline = flattenPayloadToBucketed(baselinePayload);
      const current = flattenPayloadToBucketed(payload);
      const patches = buildPatches(baseline, current);
      if (Object.keys(patches).length === 0) {
        closeEntryEdit();
        return;
      }
      try {
        const res = await fetch(`/api/submissions/${submissionId}/${url}/${entryId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patches }),
        });
        if (res.status === 409) {
          const body = (await res.json().catch(() => null)) as {
            conflicts?: FieldConflict[];
            current?: Record<string, unknown>;
          } | null;
          setActiveConflict({
            source: "entry",
            entryId,
            entryType,
            conflicts: body?.conflicts ?? [],
            pendingPatches: patches,
            serverCurrent: body?.current ?? {},
          });
          return;
        }
        if (!res.ok) {
          const errBody: unknown = await res.json().catch(() => null);
          store.getState().dispatch({
            type: "errorSet",
            message: formatApiError(errBody, "Failed to update entry"),
          });
          return;
        }
        // Server returns the re-fetched typed child row (matching
        // <type>ReadInclude — includes nested taps/branches and any
        // relations the form just touched). Replace the existing entry
        // in the store so newly-added branch taps / edited fields
        // surface immediately, not after the next polling cycle.
        const child = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        const kind = kindFromEntryType(entryType);
        if (child && kind) {
          const updated = { kind, ...child } as unknown as LoadedEntry;
          store.getState().dispatch({ type: "entryEdited", entry: updated });
        }
        closeEntryEdit();
        router.refresh();
      } catch {
        store.getState().dispatch({ type: "errorSet", message: "Failed to update entry" });
      }
    },
    [submissionId, router, store, closeEntryEdit, setActiveConflict],
  );

  const deleteEntry = useCallback(
    async (entryId: number, entryType: EntryType) => {
      store.getState().dispatch({ type: "errorSet", message: null });
      const url = URL_BY_ENTRY_TYPE[entryType];
      if (!url) {
        store.getState().dispatch({ type: "errorSet", message: "Unknown entry type" });
        return;
      }
      // Tombstone BEFORE the await so a fetch whose snapshot predates this
      // DELETE — but lands after it commits — can't re-inject the row. The
      // tombstone clears when the `deleted` channel confirms the removal; on
      // failure we settle it so a merge may surface the entry again.
      store.getState().dispatch({ type: "deletionPending", scope: "entries", id: entryId });
      try {
        const res = await fetch(`/api/submissions/${submissionId}/${url}/${entryId}`, {
          method: "DELETE",
        });
        if (!res.ok) {
          store.getState().dispatch({ type: "deletionSettled", scope: "entries", id: entryId });
          const body: unknown = await res.json().catch(() => null);
          store.getState().dispatch({
            type: "errorSet",
            message: formatApiError(body, "Failed to delete entry"),
          });
          return;
        }
        store.getState().dispatch({ type: "entryDeleted", entryId });
        router.refresh();
      } catch {
        store.getState().dispatch({ type: "deletionSettled", scope: "entries", id: entryId });
        store.getState().dispatch({ type: "errorSet", message: "Failed to delete entry" });
      }
    },
    [submissionId, router, store],
  );

  const moveEntry = useCallback(
    async (entryId: number, direction: "up" | "down") => {
      // Snapshot the current order from the store so a poll that
      // merged in a peer-device addition between click and execution
      // can't vanish from the optimistic order. The pre-move snapshot
      // is captured before dispatch so we can roll back atomically if
      // the server rejects.
      const prevEntries = store.getState().entries;
      const idx = prevEntries.findIndex((e) => e.entry.id === entryId);
      if (idx === -1) return;
      if (direction === "up" && idx === 0) return;
      if (direction === "down" && idx === prevEntries.length - 1) return;
      const swapIdx = direction === "up" ? idx - 1 : idx + 1;
      const nextEntries = [...prevEntries];
      [nextEntries[idx], nextEntries[swapIdx]] = [nextEntries[swapIdx], nextEntries[idx]];
      store.getState().dispatch({ type: "entriesReplaced", entries: nextEntries });

      try {
        const res = await fetch(`/api/submissions/${submissionId}/entries/reorder`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ order: nextEntries.map((e) => e.entry.id) }),
        });
        if (!res.ok) {
          const body: unknown = await res.json().catch(() => null);
          store.getState().dispatch({
            type: "errorSet",
            message: formatApiError(body, "Failed to reorder entries"),
          });
          store.getState().dispatch({ type: "entriesReplaced", entries: prevEntries });
        }
      } catch {
        store.getState().dispatch({ type: "errorSet", message: "Failed to reorder entries" });
        store.getState().dispatch({ type: "entriesReplaced", entries: prevEntries });
      }
    },
    [submissionId, store],
  );

  const handleSubmitLog = useCallback(async () => {
    setSubmitting(true);
    store.getState().dispatch({ type: "errorSet", message: null });
    setSubmitEntryErrors([]);

    try {
      const res = await fetch(`/api/submissions/${submissionId}/submit`, { method: "POST" });

      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          detail?: string;
          errors?: { field: string; message: string }[];
          entryErrors?: {
            entryId: number;
            label: string;
            missingCategories: { category: AttachmentCategory; categoryLabel: string }[];
          }[];
        } | null;
        store
          .getState()
          .dispatch({ type: "errorSet", message: formatApiError(body, "Failed to submit log") });
        if (body?.entryErrors) setSubmitEntryErrors(body.entryErrors);
        setSubmitting(false);
        return;
      }

      setSubmitting(false);
      router.refresh();
    } catch {
      store.getState().dispatch({ type: "errorSet", message: "Failed to submit log" });
      setSubmitting(false);
    }
  }, [submissionId, router, store]);

  const resolveConflict = useCallback(
    async (picks: Record<string, ConflictPick>) => {
      if (!activeConflict) return;
      const { conflicts, pendingPatches, serverCurrent } = activeConflict;

      // Build the resubmit payload. The 409 atomically rejected the
      // ENTIRE original PATCH, so non-conflicting fields the user was
      // already trying to change must be re-sent verbatim alongside
      // the per-field "mine" picks — otherwise those changes are
      // silently dropped and only re-saved by the next 2s autosave
      // cycle (or never, if the user closes the form first).
      // "Theirs" picks are dropped: the server already has that value
      // and we want to keep it.
      const conflictFields = new Set(conflicts.map((c) => c.field));
      const minePatches: Patches = {};
      for (const [field, patch] of Object.entries(pendingPatches)) {
        if (!conflictFields.has(field)) minePatches[field] = patch;
      }
      for (const c of conflicts) {
        if (picks[c.field] === "mine") {
          // Swap `from` to the server's current value so the
          // optimistic-lock check passes on the resubmit.
          minePatches[c.field] = { from: c.serverNow, to: pendingPatches[c.field]?.to };
        }
      }

      const url =
        activeConflict.source === "draft"
          ? `/api/submissions/${submissionId}/drafts/${activeConflict.draftId}`
          : `/api/submissions/${submissionId}/${URL_BY_ENTRY_TYPE[activeConflict.entryType]}/${activeConflict.entryId}`;

      if (Object.keys(minePatches).length > 0) {
        const res = await fetch(url, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ patches: minePatches }),
        });
        if (!res.ok) {
          store.getState().dispatch({
            type: "errorSet",
            message: "Could not save your selection. Please refresh.",
          });
          return;
        }
      }

      if (activeConflict.source === "draft") {
        // Draft conflict: merge picks into the local draft state,
        // refresh the baseline, and force-remount the open form so
        // its internal `useState(initial)` is overwritten with the
        // resolved snapshot. Without the remount, the form keeps its
        // pre-conflict per-field values, and the next keystroke
        // diffs them against the new baseline — silently reverting
        // every "theirs" pick back to the user's stale "mine" value.
        const draftId = activeConflict.draftId;
        const merged: Record<string, unknown> = { ...serverCurrent };
        // Apply every original change first — the conflict modal only
        // showed the operator the conflicting subset, but they wanted
        // ALL of these on the server. Conflict picks override below.
        for (const [field, patch] of Object.entries(pendingPatches)) {
          if (!conflictFields.has(field)) merged[field] = patch.to;
        }
        for (const c of conflicts) {
          const pick = picks[c.field] ?? "mine";
          merged[c.field] = pick === "mine" ? pendingPatches[c.field]?.to : c.serverNow;
        }
        const mergedTyped = merged as unknown as EntryFormState;
        draftBaselineRef.current.set(draftId, mergedTyped);
        store.getState().dispatch({ type: "draftPatched", draftId, data: mergedTyped });
        if (draftEntryId === draftId) {
          // Keep the held draftEntryId + addingType; overwrite only
          // addingInitial with the merged blob. EntryForm's key
          // includes `addingFormVersion`, so the bump force-remounts
          // it with the new initial state.
          store
            .getState()
            .dispatch({ type: "addingStateSet", addingType, addingInitial: mergedTyped });
          setAddingFormVersion((v) => v + 1);
        }
      } else {
        // Entry conflict: close the editor; the polling loop will pick
        // up the server's updated row on its next tick and the user
        // can re-open it with the merged state visible. Avoids the
        // complexity of re-seeding the form mid-edit.
        closeEntryEdit();
      }

      setActiveConflict(null);
      router.refresh();
    },
    [
      activeConflict,
      addingType,
      draftEntryId,
      submissionId,
      router,
      draftBaselineRef,
      store,
      closeEntryEdit,
      setActiveConflict,
    ],
  );

  // --------------------------------------------------------------------------
  // Tap-driven "start inspection" helpers
  // --------------------------------------------------------------------------

  const startLateralFromTap = useCallback(
    async (tap: {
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
    }) => {
      if (draftEntryId) {
        flushDraftSaveTimer();
        store.getState().dispatch({ type: "draftEditClosed" });
      }
      const defaults = getEntryDefaults("lateralInspection");
      if (defaults.kind !== "lateralInspection") return;
      const initial: EntryFormState = {
        ...defaults,
        address: tap.address,
        building: tap.building,
        lateralId: tap.lateralId,
        // No pipeSystem from the mainline tap — laterals are pinned
        // sewer; a storm mainline's tap must not seed a storm lateral.
        fromType: AccessPointType.M,
      };
      setShowTypeSelector(false);
      closeEntryEdit();
      // Wait for the draft id BEFORE rendering the form so the EntryForm
      // mounts once with `draftEntryId` non-null. Mounting it earlier
      // means `handleDraftSave` short-circuits while the POST is in
      // flight and any text typed in that ~50–200ms window doesn't
      // reach the server, then gets wiped when the draftEntryId arrival
      // changes the form key. createDraftEntry's draftEditOpened
      // dispatch atomically sets draftEntryId + addingType + addingInitial,
      // so no follow-up state dispatch is needed here.
      await createDraftEntry(EntryType.lateral_inspection, initial);
    },
    [createDraftEntry, draftEntryId, flushDraftSaveTimer, store, closeEntryEdit],
  );

  const startBranchInspection = useCallback(
    async (tap: {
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
    }) => {
      if (draftEntryId) {
        flushDraftSaveTimer();
        store.getState().dispatch({ type: "draftEditClosed" });
      }
      const defaults = getEntryDefaults("branchInspection");
      if (defaults.kind !== "branchInspection") return;
      const initial: EntryFormState = {
        ...defaults,
        address: tap.address,
        building: tap.building,
        lateralId: tap.lateralId,
        branchId: tap.branchId,
        // Same pin as the lateral prefill above.
        fromType: AccessPointType.F,
      };
      setShowTypeSelector(false);
      closeEntryEdit();
      // createDraftEntry's draftEditOpened dispatch sets draftEntryId
      // + addingType + addingInitial atomically — no follow-up needed.
      await createDraftEntry(EntryType.branch_inspection, initial);
    },
    [createDraftEntry, draftEntryId, flushDraftSaveTimer, store, closeEntryEdit],
  );

  useEffect(() => {
    if (addingType && entryFormRef.current) {
      entryFormRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [addingType]);

  const editable =
    status === SubmissionStatus.draft || (status === SubmissionStatus.submitted && !locked);

  const minimizedDrafts = drafts.filter((d) => d.id !== draftEntryId);
  const entryListEmpty = entries.length + minimizedDrafts.length === 0 && !addingType;

  // Result counts for the overview strip's expanded section. Only the
  // eight "has a resultCode on its typed child" kinds contribute; every
  // other kind is skipped.
  const resultCounts = useMemo(() => {
    let pass = 0;
    let review = 0;
    let fail = 0;
    for (const e of entries) {
      let rc: ResultCode | null = null;
      switch (e.kind) {
        case "mainlineInspection":
        case "lateralInspection":
        case "branchInspection":
        case "mainlineJetting":
        case "lateralJetting":
        case "branchJetting":
        case "lateralCleaning":
        case "branchCleaning":
          rc = e.resultCode;
          break;
      }
      if (rc === ResultCode.success) pass++;
      else if (rc === ResultCode.questionable) review++;
      else if (rc === ResultCode.unsuccessful) fail++;
    }
    return { pass, review, fail, total: pass + review + fail };
  }, [entries]);

  // --------------------------------------------------------------------------
  // Render
  // --------------------------------------------------------------------------

  return (
    <SubmissionStoreContext.Provider value={store}>
      <ProjectPropertyCacheProvider projectId={initialProjectId} liveProperties={liveProperties}>
        <div className="space-y-4">
          {error && (
            <div className="rounded-md bg-red-50 p-3 text-sm text-red-700 space-y-2">
              <div>{error}</div>
              {submitEntryErrors.length > 0 && (
                <ul className="text-xs space-y-1 ml-4 list-disc marker:text-red-400">
                  {submitEntryErrors.map((e) => (
                    <li key={e.entryId}>
                      <span className="font-medium">{e.label}</span>
                      <span className="text-red-600">
                        {" — "}
                        {e.missingCategories.map((c) => c.categoryLabel).join(", ")}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Overview — footage + live status at a glance; expands to the
            per-system / lateral-branch breakdowns and the result counts.
            Replaces the old stat cards + the standalone status pane. */}
          <div className="rounded-lg border border-gray-200 bg-white text-sm">
            <button
              type="button"
              onClick={() => setOverviewExpanded((o) => !o)}
              aria-expanded={overviewExpanded}
              aria-controls="submission-overview-detail"
              className="flex w-full items-center gap-x-4 px-4 py-2.5 text-left hover:bg-gray-50 transition-colors"
            >
              <LiveDot status={transportStatus} />
              <span className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
                <span className="flex items-baseline gap-1.5">
                  <span className="font-medium text-gray-500">Mainline</span>
                  <span className="font-semibold text-gray-900">
                    {metrics.mainlineFt.toLocaleString()} ft
                  </span>
                </span>
                <span className="flex items-baseline gap-1.5">
                  <span className="font-medium text-gray-500">Laterals</span>
                  <span className="font-semibold text-gray-900">
                    {metrics.lateralCount + metrics.branchCount}
                    {metrics.lateralTotalFt > 0 && (
                      <span className="ml-1.5 font-normal text-gray-500">
                        {"·"} {metrics.lateralTotalFt.toLocaleString()} ft
                      </span>
                    )}
                  </span>
                </span>
              </span>
              <ChevronRight
                className={`ml-auto h-4 w-4 shrink-0 text-gray-400 transition-transform ${overviewExpanded ? "rotate-90" : ""}`}
              />
            </button>
            {overviewExpanded && (
              <div
                id="submission-overview-detail"
                className="space-y-3 border-t border-gray-100 px-4 py-3 text-sm"
              >
                {(metrics.mainlineFt > 0 || metrics.lateralCount + metrics.branchCount > 0) && (
                  <div className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
                    {metrics.mainlineFt > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                          Mainline
                        </div>
                        {metrics.sewerFt > 0 && (
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="flex items-center gap-1.5 text-gray-600">
                              <span className="h-1.5 w-1.5 rounded-full bg-green-500" />
                              Sewer
                            </span>
                            <span className="font-medium tabular-nums text-gray-900">
                              {Math.round(metrics.sewerFt).toLocaleString()} ft
                            </span>
                          </div>
                        )}
                        {metrics.stormFt > 0 && (
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="flex items-center gap-1.5 text-gray-600">
                              <span className="h-1.5 w-1.5 rounded-full bg-blue-500" />
                              Storm
                            </span>
                            <span className="font-medium tabular-nums text-gray-900">
                              {Math.round(metrics.stormFt).toLocaleString()} ft
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                    {metrics.lateralCount + metrics.branchCount > 0 && (
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">
                          Laterals
                        </div>
                        {metrics.lateralCount > 0 && (
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-gray-600">
                              Lateral{" "}
                              <span className="text-gray-400">({metrics.lateralCount})</span>
                            </span>
                            <span className="font-medium tabular-nums text-gray-900">
                              {Math.round(metrics.lateralOnlyFt).toLocaleString()} ft
                            </span>
                          </div>
                        )}
                        {metrics.branchCount > 0 && (
                          <div className="flex items-baseline justify-between gap-3">
                            <span className="text-gray-600">
                              Branch <span className="text-gray-400">({metrics.branchCount})</span>
                            </span>
                            <span className="font-medium tabular-nums text-gray-900">
                              {Math.round(metrics.branchFt).toLocaleString()} ft
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
                {resultCounts.total > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {resultCounts.pass > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-green-50 px-2.5 py-0.5 text-xs">
                        <span className="h-2 w-2 rounded-full bg-green-500" />
                        <span className="font-semibold text-green-700">{resultCounts.pass}</span>
                        <span className="text-green-700/80">pass</span>
                      </span>
                    )}
                    {resultCounts.review > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-yellow-50 px-2.5 py-0.5 text-xs">
                        <span className="h-2 w-2 rounded-full bg-yellow-500" />
                        <span className="font-semibold text-yellow-700">{resultCounts.review}</span>
                        <span className="text-yellow-700/80">review</span>
                      </span>
                    )}
                    {resultCounts.fail > 0 && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-0.5 text-xs">
                        <span className="h-2 w-2 rounded-full bg-red-500" />
                        <span className="font-semibold text-red-700">{resultCounts.fail}</span>
                        <span className="text-red-700/80">fail</span>
                      </span>
                    )}
                  </div>
                )}
                {metrics.mainlineFt === 0 &&
                  metrics.lateralCount + metrics.branchCount === 0 &&
                  resultCounts.total === 0 && (
                    <p className="text-xs text-gray-400">No inspection footage or results yet.</p>
                  )}
              </div>
            )}
          </div>

          {/* Step tabs */}
          <div className="flex border-b border-gray-200">
            <button
              type="button"
              onClick={() => {
                setStep("entries");
                store.getState().dispatch({ type: "entriesTabSeen" });
              }}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                step === "entries"
                  ? "border-[#1e3a5f] text-[#1e3a5f]"
                  : "border-transparent text-gray-500 hover:text-gray-700"
              }`}
            >
              Entries
              <span className="ml-1.5 text-xs text-gray-400">
                ({entries.length + drafts.length})
              </span>
              {newEntryCount > 0 && (
                <span
                  className="ml-1.5 inline-flex items-center justify-center rounded-full bg-blue-600 px-1.5 text-[10px] font-semibold text-white"
                  aria-label={`${newEntryCount} new since last view`}
                >
                  +{newEntryCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setStep("attachments")}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                step === "attachments"
                  ? "border-[#1e3a5f] text-[#1e3a5f]"
                  : "border-transparent text-gray-500 hover:text-gray-700"
              }`}
            >
              Attachments
              <span
                className={`ml-1.5 text-xs ${status === SubmissionStatus.draft && !hasRequiredMap(logFiles) ? "text-red-500 font-semibold" : "text-gray-400"}`}
              >
                ({logFiles.length})
              </span>
            </button>
            {history && historyLookups && (
              <button
                type="button"
                onClick={() => setStep("history")}
                className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                  step === "history"
                    ? "border-[#1e3a5f] text-[#1e3a5f]"
                    : "border-transparent text-gray-500 hover:text-gray-700"
                }`}
              >
                History
                <span className="ml-1.5 text-xs text-gray-400">({history.length})</span>
              </button>
            )}
          </div>

          {step === "entries" && (
            <>
              {/* Entry list */}
              {entryListEmpty ? (
                <div className="rounded-lg border border-gray-200 bg-white p-8 text-center">
                  <p className="text-gray-500">No entries yet. Add your first inspection entry.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {/* Minimized drafts */}
                  {minimizedDrafts.map((draft) => (
                    <div
                      key={`draft-${draft.id}`}
                      className="rounded-lg border-2 border-dashed border-amber-300 bg-amber-50/50 px-4 py-2.5 cursor-pointer hover:bg-amber-50"
                      onClick={() => {
                        const data = draft.data as EntryFormState;
                        closeEntryEdit();
                        store.getState().dispatch({
                          type: "draftEditOpened",
                          draftId: draft.id,
                          addingType: draft.entryType,
                          addingInitial: data,
                        });
                        // Re-pin baseline to the snapshot we're mounting
                        // the form with. Polling keeps baseline + draft.data
                        // in lockstep while the form is closed (G1 fix), so
                        // these usually match — but a flush PATCH that
                        // raced an in-flight poll could briefly diverge.
                        // Explicitly aligning here means the form's first
                        // diff after reopen captures only the operator's
                        // intended changes, never accidental peer reverts.
                        draftBaselineRef.current.set(draft.id, data);
                      }}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm">
                          <span className="text-amber-600 font-medium">Draft — </span>
                          {EntryTypeLabel[draft.entryType]}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setPendingDiscardDraftId(draft.id);
                          }}
                          className="p-1 text-gray-400 hover:text-red-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}

                  {/* Finalized entries */}
                  {entries.map((entry, idx) => (
                    <EntryRow
                      key={entry.entry.id}
                      entry={entry}
                      idx={idx}
                      isLast={idx === entries.length - 1}
                      editable={editable}
                      categoryRequirementsByEntryType={categoryRequirementsByEntryType}
                      submissionId={submissionId}
                      projectLocation={projectLocation}
                      projectId={initialProjectId}
                      timeZone={timeZone}
                      siblingAccessPointIds={siblingAccessPointIds}
                      draftSaving={draftSaving}
                      recentlyArrived={recentlyArrived.has(entry.entry.id)}
                      moveEntry={moveEntry}
                      setPendingDeleteId={setPendingDeleteId}
                      updateEntry={updateEntry}
                      startLateralFromTap={startLateralFromTap}
                      startBranchInspection={startBranchInspection}
                    />
                  ))}
                </div>
              )}

              {/* Add entry form */}
              {editable && addingType && addingInitial && (
                <div
                  ref={entryFormRef}
                  className="rounded-lg border border-amber-200 bg-amber-50 p-4"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-medium text-amber-700">
                      Draft — {EntryTypeLabel[addingType]}
                    </span>
                    {draftEntryId && (
                      <button
                        type="button"
                        onClick={() => {
                          // Minimize keeps the draft alive — flush so the
                          // last <2s of typing reaches the server before
                          // the form is unmounted.
                          flushDraftSaveTimer();
                          store.getState().dispatch({ type: "draftEditClosed" });
                        }}
                        className="text-xs text-gray-500 hover:text-gray-700"
                      >
                        Minimize
                      </button>
                    )}
                  </div>
                  <EntryForm
                    // Stable per-draft key — DO NOT include `draft.updatedAt`.
                    // EntryForm seeds its internal `<Type>Input` state from
                    // `initial` on mount only, so any change to this key
                    // remounts the form and resets every field to the last
                    // server-confirmed snapshot. Including `updatedAt` made
                    // every successful auto-save remount the form (server
                    // bumps `updatedAt` → next poll absorbs it → key flips →
                    // wipe), erasing whatever the user typed in the gap
                    // between save success and polling absorption.
                    //
                    // `addingFormVersion` is the deliberate remount escape
                    // hatch — bumped only when conflict resolution needs to
                    // overwrite the form's internal state with the merged
                    // per-field picks. Polling never bumps it.
                    key={`add-${draftEntryId}-v${addingFormVersion}`}
                    initial={addingInitial}
                    onSubmit={(payload) => {
                      // POST flows (finalize / addEntry) don't carry patches;
                      // the baselinePayload arg from the form is unused here.
                      if (draftEntryId) {
                        void finalizeEntry(draftEntryId, payload, addingType);
                      } else {
                        void addEntry(payload, addingType);
                      }
                    }}
                    onCancel={() => {
                      if (draftEntryId) {
                        setPendingDiscardDraftId(draftEntryId);
                      } else {
                        store.getState().dispatch({
                          type: "addingStateSet",
                          addingType: null,
                          addingInitial: null,
                        });
                      }
                    }}
                    cancelLabel={draftEntryId ? "Discard draft" : "Close"}
                    cancelVariant={draftEntryId ? "destructive" : "default"}
                    onDraftSave={draftEntryId ? handleDraftSave : undefined}
                    saving={draftSaving}
                    submitLabel="Save"
                    projectLocation={projectLocation}
                    projectId={initialProjectId}
                    siblingAccessPointIds={siblingAccessPointIds}
                    photoConfig={(() => {
                      if (!draftEntryId) return undefined;
                      const draftRow = drafts.find((d) => d.id === draftEntryId);
                      if (!draftRow) return undefined;
                      const draftReqs = categoryRequirementsByEntryType[addingType] ?? [];
                      return {
                        target: {
                          kind: "draft" as const,
                          draftId: draftEntryId,
                          submissionId,
                        },
                        requirements: draftReqs.map((r) => ({
                          category: r.category,
                          required: r.required,
                          minCount: r.minCount,
                          sortOrder: r.sortOrder,
                          allowedFileTypes: r.allowedFileTypes,
                        })),
                        photos: draftRow.attachments ?? [],
                      };
                    })()}
                  />
                </div>
              )}

              {editable && showTypeSelector && (
                <EntryPickerModal
                  onClose={() => setShowTypeSelector(false)}
                  onSelect={(typeId) => {
                    if (draftEntryId) {
                      // Switching from an open draft to a new one — flush
                      // the pending PATCH so any text typed in the last
                      // <2s lands on the server before we minimize.
                      flushDraftSaveTimer();
                      store.getState().dispatch({ type: "draftEditClosed" });
                    }
                    const kind = KIND_BY_ENTRY_TYPE[typeId];
                    if (!kind) return;
                    const fresh = getEntryDefaults(kind);
                    // Carryforward walks the operator's OWN sequence —
                    // entries that arrived from another device via the
                    // change-stream are excluded so a colleague's
                    // address/IDs never pre-fill this operator's next
                    // entry (docs/entry/carryforward.md
                    // § Sourcing).
                    const initial = applyCarryforward(
                      fresh,
                      entries.filter((e) => !remoteEntryIds.has(e.entry.id)),
                    );
                    setShowTypeSelector(false);
                    // Render the form only after the draft id is known —
                    // see the comment in startLateralFromTap above. The
                    // ~50–200ms POST window leaves the entries tab momentarily
                    // empty of an "adding" panel; the picker's onSelect is
                    // sync so we kick the create off as a void promise.
                    // createDraftEntry's draftEditOpened dispatch sets all
                    // three fields atomically — no follow-up needed.
                    void createDraftEntry(typeId, initial);
                  }}
                />
              )}

              {/* Bottom actions */}
              <div className="flex items-center gap-3 pt-2">
                {editable && (
                  <button
                    type="button"
                    onClick={() => {
                      if (addingType) {
                        // Closing the form — same semantics as Minimize:
                        // the draft persists, so flush any pending text
                        // before the form unmounts.
                        flushDraftSaveTimer();
                        store.getState().dispatch({ type: "draftEditClosed" });
                      } else {
                        setShowTypeSelector(!showTypeSelector);
                      }
                    }}
                    className={`inline-flex items-center gap-2 rounded-md border px-4 py-2 text-sm font-medium transition-colors ${
                      showTypeSelector || addingType
                        ? "border-gray-400 bg-gray-100 text-gray-500 hover:bg-gray-200"
                        : "border-gray-300 bg-white text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    {showTypeSelector || addingType ? (
                      <>
                        <X className="h-4 w-4" />
                        Cancel
                      </>
                    ) : (
                      <>
                        <Plus className="h-4 w-4" />
                        Add Entry
                      </>
                    )}
                  </button>
                )}

                {entries.length > 0 && status !== SubmissionStatus.archived && (
                  <button
                    type="button"
                    onClick={() => setStep("attachments")}
                    className="inline-flex items-center gap-2 rounded-md bg-[#1e3a5f] px-4 py-2 text-sm font-medium text-white hover:bg-[#2a4d7a] transition-colors ml-auto"
                  >
                    Next
                    <ChevronRight className="h-4 w-4" />
                  </button>
                )}
              </div>
            </>
          )}

          {step === "attachments" && (
            <>
              <AttachmentsStep
                submissionId={submissionId}
                initialFiles={logFiles}
                submissionCategoryAllowedFileTypes={submissionCategoryAllowedFileTypes}
                editable={editable}
              />

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setStep("entries")}
                  className="inline-flex items-center gap-2 rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 transition-colors"
                >
                  <ChevronRight className="h-4 w-4 rotate-180" />
                  Back to Entries
                </button>

                {status === SubmissionStatus.draft && (
                  <button
                    type="button"
                    onClick={() => setPendingAction("submit")}
                    disabled={submitting || !hasRequiredMap(logFiles)}
                    className="inline-flex items-center gap-2 rounded-md bg-[#1e3a5f] px-4 py-2 text-sm font-medium text-white hover:bg-[#2a4d7a] disabled:opacity-50 transition-colors ml-auto"
                  >
                    <Send className="h-4 w-4" />
                    {submitting ? "Submitting..." : "Submit Log"}
                  </button>
                )}
              </div>
            </>
          )}

          {step === "history" && history && historyLookups && (
            <SubmissionHistory events={history} lookups={historyLookups} />
          )}

          <ConfirmModal
            open={pendingAction === "submit"}
            onClose={() => setPendingAction(null)}
            onConfirm={() => {
              setPendingAction(null);
              void handleSubmitLog();
            }}
            title="Submit submission?"
            message="This will lock the log and send a notification to management."
            confirmLabel="Submit"
            loading={submitting}
          />

          {arrivalToast !== null && (
            <div
              className="pointer-events-none fixed top-4 left-1/2 z-50 -translate-x-1/2 animate-in fade-in slide-in-from-top-2 duration-200"
              role="status"
              aria-live="polite"
            >
              <div className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-lg">
                {arrivalToast === 1
                  ? "1 new entry added by another device."
                  : `${arrivalToast} new entries added by another device.`}
              </div>
            </div>
          )}

          <ConfirmModal
            open={pendingDeleteId !== null}
            onClose={() => setPendingDeleteId(null)}
            onConfirm={() => {
              const id = pendingDeleteId!;
              const entry = entries.find((e) => e.entry.id === id);
              setPendingDeleteId(null);
              if (entry) void deleteEntry(id, entry.entry.entryType);
            }}
            title="Delete this entry?"
            message="This action cannot be undone."
            confirmLabel="Delete"
            variant="danger"
          />

          <ConfirmModal
            open={pendingDiscardDraftId !== null}
            onClose={() => setPendingDiscardDraftId(null)}
            onConfirm={() => {
              const id = pendingDiscardDraftId!;
              setPendingDiscardDraftId(null);
              void cancelDraftEntry(id);
            }}
            title="Discard draft?"
            message="Any work you've entered on this draft will be lost. This cannot be undone."
            confirmLabel="Discard"
            variant="warning"
          />

          <ConflictModal
            open={activeConflict !== null}
            conflicts={activeConflict?.conflicts ?? []}
            pendingPatches={activeConflict?.pendingPatches ?? {}}
            onResolve={(picks) => void resolveConflict(picks)}
          />
        </div>
      </ProjectPropertyCacheProvider>
    </SubmissionStoreContext.Provider>
  );
}

// ============================================================================
// LiveDot
// ============================================================================

function LiveDot({ status }: { status: "live" | "polling" | "paused" | "error" }) {
  const color =
    status === "live"
      ? "bg-green-500"
      : status === "polling"
        ? "bg-yellow-500"
        : status === "paused"
          ? "bg-amber-500"
          : "bg-red-500";
  const title =
    status === "live"
      ? "Live — connected to realtime"
      : status === "polling"
        ? "Realtime down — polling every 10s"
        : status === "paused"
          ? "Sync paused (tab hidden or offline)"
          : "Sync failed — will retry";
  return (
    <span
      className={cn("inline-block h-2 w-2 rounded-full", color)}
      title={title}
      aria-label={title}
    />
  );
}
