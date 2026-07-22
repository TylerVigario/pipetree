/**
 * Shared types for the resumable-upload client.
 *
 * Mirrors the wire shape from docs/platform/resumable-uploads.md. The
 * IndexedDB queue stores `UploadQueueItem` rows; the runner walks them
 * and drives the `/api/attachments/sessions/*` lifecycle.
 */

import type { AttachmentCategory, CaptureSource } from "@/lib/enum-metadata";

/** Image-kind capture metadata ferried through init → complete sidecar. */
export interface ImageMetadataInput {
  capturedAt: string; // ISO 8601
  captureSource: CaptureSource;
  latitude: number | null;
  longitude: number | null;
  gpsAccuracy: number | null;
  heading: number | null;
  headingAccuracy: number | null;
  pitch: number | null;
  orientation: string | null;
}

export type UploadScope = "submission" | "entry" | "draft";

/** One milestone in a row's end-to-end trace — enqueue, init,
 *  pathway choice, completing, frozen-resume, auth-park, attempt
 *  failure. Milestone-granularity on purpose: per-chunk timing lives
 *  in the server's access log; the client trace carries the
 *  decisions. Shipped with POST /complete and persisted server-side
 *  as `UploadTrace.clientTrace` — see docs/platform/
 *  resumable-uploads.md "End-to-end trace". */
export interface UploadTraceEvent {
  /** epoch ms */
  t: number;
  /** milestone name (`enqueue`, `init`, `pathway.bgfetch`, …) */
  e: string;
  /** compact event data (small scalars only) */
  d?: Record<string, unknown>;
}

export type UploadStatus =
  | "pending" // queued, no work has started
  | "uploading" // active runner pass
  | "completing" // all chunks uploaded; awaiting POST /complete
  | "pending_auth" // parked: session expired mid-upload (401); the runner unparks once a session probe succeeds
  | "failed"; // attempts exhausted

export interface UploadQueueItem {
  /** Client-side identity. UUID generated at enqueue time. */
  localId: string;
  /** Server-assigned upload session id. Null until init succeeds. */
  uploadId: string | null;
  submissionId: number;
  scope: UploadScope;
  /** entryId or draftId; null for submission scope. */
  scopeId: number | null;
  category: AttachmentCategory;
  caption: string | null;
  imageMetadata: ImageMetadataInput | null;
  /** The file blob. Persisted in IDB so reload-then-resume works. */
  file: Blob;
  fileName: string;
  fileSize: number;
  fileType: string;
  /** Negotiated by the server at init. Null until init succeeds. */
  chunkSize: number | null;
  totalChunks: number | null;
  /** Hint cache; the server's resume-probe is authoritative. */
  chunksUploaded: number[];
  status: UploadStatus;
  attempts: number;
  lastError: string | null;
  /** Set on complete; lets the form swap its placeholder for the
   *  real Attachment record. Null until complete returns. */
  attachmentId: number | null;
  /** True once the runner has handed the chunk PUTs to Background
   *  Fetch. On a probe-404 for such a row, the runner treats it as
   *  "already completed in the background" rather than re-initing
   *  from byte zero. Always false on browsers without Background
   *  Fetch support — the in-page chunk loop runs there. */
  backgroundFetchRegistered: boolean;
  /** Set ONLY when the Background Fetch *registration API itself*
   *  malfunctioned for this row (`backgroundFetch.fetch()` threw —
   *  quota, permissions, browser bug). Demotes the row to the
   *  in-page engine permanently. Network outcomes (stuck watchdog,
   *  bad-status, SW failure broadcasts) deliberately do NOT set
   *  this: those retry the BG Fetch engine via the
   *  progress-aware ladder — engine choice is by capability, never
   *  by network weather. */
  backgroundFetchAbandoned: boolean;
  /** Per-attempt journal — one entry appended per `processOne` pass
   *  on the failure exit path. (SW failure broadcasts no longer
   *  append: they requeue the row and the runner's own pass does the
   *  journaling.) Bounded
   *  by MAX_ATTEMPTS, so storage stays fixed. The terminal Sentry
   *  capture serializes this as `contexts.uploadHistory` so the event
   *  shows the full retry journey for replayability ("first attempt
   *  died at chunk-3 with a 503; second attempt got further but
   *  stalled in BG Fetch; third hit the chunks fast but failed at
   *  /complete with 410 …"). Drives per-attempt unreliability
   *  diagnosis without flooding Sentry with one event per transient
   *  hiccup. Successful passes don't write a journal entry — the row
   *  gets deleted on success, so anything we'd write would vanish
   *  before being read. */
  attemptLog: UploadAttempt[];
  /** End-to-end milestone trace (see `UploadTraceEvent`). Appended at
   *  lifecycle decisions, capped at TRACE_CAP, shipped with
   *  /complete. Pre-existing IDB rows lack the field — readers
   *  defend with `?? []` (same rule as `attemptLog`). */
  trace: UploadTraceEvent[];
  createdAt: number;
  updatedAt: number;
}

/** One pass through `processOne` for a queue row. Captures the phase
 *  reached, the pathway taken, and the chunk-progress delta so the
 *  terminal capture can show how each attempt actually fared rather
 *  than just "5 attempts, final error: X". Only persisted at failure
 *  exit (or by `markSiblingRowFailed` for the SW-broadcast path) — see
 *  `UploadQueueItem.attemptLog` for the storage rule. */
export interface UploadAttempt {
  /** 1-indexed attempt number — matches the row's `attempts` field at
   *  the start of this pass. */
  n: number;
  startedAt: number;
  /** Always set when the entry is persisted; entries only land in the
   *  journal at failure exit, not while the pass is in flight. */
  endedAt: number;
  /** Where in the lifecycle this pass ended. Always one of the
   *  failure-reachable phases — `complete` doesn't appear because
   *  successful passes don't write a journal entry (the row gets
   *  deleted on success). */
  phase: "init" | "probe" | "chunks" | "completing";
  /** Which upload pathway this attempt used. Null until the runner
   *  reaches the chunk-PUT step (init/probe failures stay null). */
  pathway: "bgfetch" | "inpage" | null;
  chunksUploadedAtStart: number;
  chunksUploadedAtEnd: number;
  /** Failure message for this pass. Always set since entries are only
   *  persisted on the failure path. */
  error: string;
}

/** Server response shape for the wire endpoints. */
export interface UploadInitResponse {
  uploadId: string;
  chunkSize: number;
  expiresAt: string;
}

export interface UploadProbeResponse {
  uploadId: string;
  receivedChunks: number[];
  totalChunks: number;
  chunkSize: number;
  expiresAt: string;
}

/** Shape returned by `POST /complete`. Matches the existing Attachment
 *  GET response, which is what `EntryAttachments` and `AttachmentsStep`
 *  already consume. */
export interface UploadCompleteResponse {
  id: number;
  category: AttachmentCategory;
  filePath: string;
  fileName: string;
  fileSize: number;
  fileType: import("@/lib/enum-metadata").FileType;
  caption: string | null;
  createdAt: string;
  imageMetadata: {
    latitude: number | null;
    longitude: number | null;
    gpsAccuracy: number | null;
    heading: number | null;
    headingAccuracy: number | null;
    pitch: number | null;
    orientation: string | null;
    capturedAt: string;
    captureSource: CaptureSource;
  } | null;
}

/** Subscriber callback shape — UI consumers call `subscribe()` to get
 *  per-item progress and completion notifications. Scope fields are
 *  carried on every event so `useUploadStatusForScope` can filter by
 *  event payload directly, without an async IDB roundtrip. A previous
 *  matched-set design lost completion events when a fast upload's
 *  `complete` broadcast arrived before the listener's first refresh
 *  resolved. */
export interface UploadEvent {
  localId: string;
  /** Submission this upload belongs to. */
  submissionId: number;
  /** Scope binding of the upload's IDB row. */
  scope: UploadScope;
  /** entryId or draftId; null for submission scope. */
  scopeId: number | null;
  status: UploadStatus | "complete" | "cancelled";
  /** Fraction in [0, 1] when status === "uploading". */
  progress: number;
  /** Set when status === "complete". */
  attachment?: UploadCompleteResponse;
  /** Set when status === "failed". */
  error?: string;
}

export type UploadEventListener = (event: UploadEvent) => void;
