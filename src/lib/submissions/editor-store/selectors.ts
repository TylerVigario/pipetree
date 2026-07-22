/**
 * Submission editor selectors. Pure functions over `SubmissionState`.
 * Components consume state through these (via the Zustand selector
 * arg) so re-renders stay scoped to the slice they care about.
 *
 * Spec: `docs/architecture/submission-editor-state.md` § "Selectors".
 */

import type { LoadedEntry } from "@/lib/submissions/entries/load";
import type { DraftEntry, DraftAttachment } from "@/lib/submissions/draft-types";
import type { SubmissionAttachment } from "@/app/(dashboard)/submissions/[id]/attachments-step";
import type { AnyAttachment, SubmissionState } from "./types";
import type { UploadScope } from "@/lib/uploads/types";

/** Return the attachments owned by a given scope.
 *  - submission-scope: reads `state.attachments`.
 *  - draft-scope: reads the matching draft's nested `attachments`.
 *  - entry-scope: reads the matching `LoadedEntry`'s
 *    `entry.attachments` (the typed-child Prisma row). Same shape
 *    as `DraftAttachment`. */
export function selectAttachmentsForScope(
  state: SubmissionState,
  scope: UploadScope,
  scopeId: number | null,
): AnyAttachment[] {
  if (scope === "submission") return state.attachments;
  if (scopeId === null) return EMPTY_ANY_ATTACHMENTS;
  if (scope === "draft") {
    const draft = state.drafts.find((d) => d.id === scopeId);
    return draft?.attachments ?? EMPTY_ANY_ATTACHMENTS;
  }
  // Entry-scope.
  const entry = state.entries.find((e) => e.entry.id === scopeId);
  return entry?.entry.attachments ?? EMPTY_ANY_ATTACHMENTS;
}

// Stable empty-array sentinel for the multi-scope union return type.
const EMPTY_ANY_ATTACHMENTS: AnyAttachment[] = [];

/** The draft currently open in the form, or null. */
export function selectActiveDraft(state: SubmissionState): DraftEntry | null {
  if (state.draftEntryId === null) return null;
  return state.drafts.find((d) => d.id === state.draftEntryId) ?? null;
}

/** The entry currently open for edit, or null. */
export function selectEditableEntry(state: SubmissionState): LoadedEntry | null {
  if (state.editingEntryId === null) return null;
  return state.entries.find((e) => e.entry.id === state.editingEntryId) ?? null;
}

/** Identifier for whichever record (entry or draft) is currently
 *  held by the editor. `useChangeStream` reads this via getState() to
 *  pass to the merge for held-record protection. */
export function selectHeldRecordId(
  state: SubmissionState,
): { kind: "entry"; id: number } | { kind: "draft"; id: number } | null {
  if (state.editingEntryId !== null) return { kind: "entry", id: state.editingEntryId };
  if (state.draftEntryId !== null) return { kind: "draft", id: state.draftEntryId };
  return null;
}

/** Submission-scope attachments only — convenience wrapper for
 *  AttachmentsStep. */
export function selectSubmissionAttachments(state: SubmissionState): SubmissionAttachment[] {
  return state.attachments;
}

// Stable empty-array sentinel used by selectors that may return no
// data — returning a fresh `[]` would force every Zustand subscriber
// to re-render on every state change (Object.is fails on each new
// array). Convention: do not mutate.
const EMPTY_DRAFT_ATTACHMENTS: DraftAttachment[] = [];

/** Per-draft attachment list. Returns empty when the draft id isn't
 *  in state (already finalized / discarded). Same reference each
 *  call when there's nothing to return. */
export function selectDraftAttachments(state: SubmissionState, draftId: number): DraftAttachment[] {
  return state.drafts.find((d) => d.id === draftId)?.attachments ?? EMPTY_DRAFT_ATTACHMENTS;
}
