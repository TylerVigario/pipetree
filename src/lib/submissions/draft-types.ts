/**
 * Shared shape for active (non-tombstone) DraftEntry rows as the
 * editor surface sees them. Lifted out of `submission-editor.tsx`
 * so the store layer can type against it without a circular import.
 *
 * Companion to `LoadedEntry` (from `@/lib/submissions/entries/load`)
 * and `SubmissionAttachment` (from `attachments-step.tsx`). The three
 * together are what the editor's poll snapshot / SSE delta carry.
 */

import type { AttachmentCategory, CaptureSource, EntryType, FileType } from "@/lib/enum-metadata";

export interface DraftEntry {
  id: number;
  submissionId: number;
  entryType: EntryType;
  sortOrder: number;
  /** Typed form-state jsonb blob. Shape matches the matching
   *  `<Type>Input` / `EntryFormState` variant for the draft's
   *  `entryType`. */
  data: unknown;
  createdAt: Date | string;
  updatedAt: Date | string;
  attachments?: DraftAttachment[];
}

/** Per-row shape carried under `DraftEntry.attachments`. Same fields
 *  the entry-photos / attachments-step components consume. */
export interface DraftAttachment {
  id: number;
  submissionId: number;
  entryId: number | null;
  draftId: number | null;
  category: AttachmentCategory;
  filePath: string;
  fileName: string;
  fileSize: number;
  fileType: FileType;
  caption: string | null;
  createdAt: Date | string;
  imageMetadata: {
    latitude: number | null;
    longitude: number | null;
    gpsAccuracy: number | null;
    heading: number | null;
    headingAccuracy: number | null;
    pitch: number | null;
    orientation: string | null;
    capturedAt: Date | string;
    captureSource: CaptureSource;
  } | null;
  pdfMetadata: {
    pageCount: number;
    title: string | null;
    author: string | null;
    latitude: number | null;
    longitude: number | null;
  } | null;
}
