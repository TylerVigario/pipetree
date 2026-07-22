/**
 * Submission editor store — public surface. See
 * `docs/architecture/submission-editor-state.md`.
 */

export { reducer } from "./reducer";
export {
  createSubmissionStore,
  SubmissionStoreContext,
  useSubmissionDispatch,
  useSubmissionState,
  useSubmissionStoreApi,
} from "./store";
export type { SubmissionStore } from "./store";
export type {
  ActiveConflict,
  AnyAttachment,
  AttachmentScope,
  SubmissionAction,
  SubmissionState,
} from "./types";
export {
  selectActiveDraft,
  selectAttachmentsForScope,
  selectDraftAttachments,
  selectEditableEntry,
  selectHeldRecordId,
  selectSubmissionAttachments,
} from "./selectors";
