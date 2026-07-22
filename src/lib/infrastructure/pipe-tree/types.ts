// ============================================================================
// Types — pipe-tree query layer
//
// Every pipe-tree entity implements the `Status<V, K>` primitive: four
// shared fields (`status`, `statusDescription`, `diagnostics`,
// `diagnosticCounts`) with scope-specific verdict and kind enums.
// See docs/pipe-tree/status-diagnostics.md for the primitive spec.
//
// Closed dev-controlled sets (`AccessPointType`, `AttachmentCategory`,
// `BranchTapObligationLevel`, `Direction`, `FileType`, `PipeSystem`,
// `QcStatus`, `ResultCode`, `TapObligationLevel`, ...) are all Postgres
// enums imported from `@/lib/enum-metadata` and typed end-to-end —
// no FK lookups. Display strings come from the matching `<Enum>Label`
// map (`PipeTypeLabel`, `ResultCodeLabel`, etc.). Access point ids
// render as the type code + instance id (`"MH 280"`) via
// `formatAccessPointById` in `src/lib/access-points/access-points.ts`.
// ============================================================================

import type {
  AccessPointType,
  AttachmentCategory,
  BranchTapObligationLevel,
  CaptureSource,
  Direction,
  FileType,
  PipeSystem,
  QcStatus,
  ResultCode,
  TapObligationLevel,
} from "@/lib/enum-metadata";

// ============================================================================
// Status primitive
// ============================================================================

/**
 * Shared primitive implemented by every entity (Address, Lateral,
 * Branch, LateralSegment, BranchSegment, MainlineSegment). Carries the
 * aggregate verdict, description, typed diagnostic list, and precomputed
 * per-kind counts.
 */
export interface Status<V extends string, K extends string> {
  /** One-word verdict for row/header display. Per-entity enum. */
  status: V;
  /** Short human description matching `status`. */
  statusDescription: string;
  /** Every issue at this entity's scope. Self-owned only — children
   *  carry their own. The Address-level rollup flattens descendants. */
  diagnostics: Diagnostic<K>[];
  /** Per-kind count, precomputed for UI filters and badges. */
  diagnosticCounts: Partial<Record<K, number>>;
}

export interface Diagnostic<K extends string> {
  kind: K;
  severity: DiagnosticSeverity;
  target: DiagnosticTarget;
  resolution: string;
  resolver: DiagnosticResolver;
  /** Address-flat view only. Absent on per-entity surfaces. */
  ownership?: DiagnosticOwnership;
}

export type DiagnosticSeverity = "error" | "warning" | "info";
export type DiagnosticResolver = "operator" | "pm" | "auto";
export type DiagnosticOwnership = "local" | "inbound" | "outbound" | "tap-declared";

export type DiagnosticTarget =
  // Address side
  | { scope: "address"; propertyId: number }
  | { scope: "building"; propertyId: number; name: string | null }
  | { scope: "lateral"; lateralKey: string }
  | { scope: "tap-declared-lateral"; propertyId: number; lateralId: string }
  | { scope: "branch"; branchKey: string }
  | { scope: "lateral-segment"; segmentKey: string; lateralKey: string }
  | { scope: "branch-segment"; segmentKey: string; branchKey: string }
  // Mainline side
  | { scope: "mainline-segment"; segmentKey: string }
  // Shared
  | { scope: "entry"; entryId: number };

// ============================================================================
// Verdict enums
// ============================================================================

export type VerdictCore = "complete" | "incomplete" | "not_started" | "pending_review";

export type AddressVerdict = VerdictCore | "unlinked" | "conflicted";
export type LateralVerdict = VerdictCore | "unlinked" | "conflicted";
export type BranchVerdict = VerdictCore | "unlinked" | "conflicted";

// Segments use VerdictCore unmodified — the specific failure reason
// lives in the diagnostic kind, not the verdict.
export type LateralSegmentVerdict = VerdictCore;
export type BranchSegmentVerdict = VerdictCore;
export type MainlineSegmentVerdict = VerdictCore;

// ============================================================================
// Diagnostic kind enums
// ============================================================================

/**
 * Shared base across every pipe-type segment. Continuation-pairing
 * produces these regardless of which pipe the segment is on.
 */
export type SegmentDiagnosticKindBase =
  | "not_inspected"
  | "unpaired_continuation"
  | "all_attempts_failed"
  | "edge_blocked_by_pending_review";

// Per-pipe-type kind aliases — today all three are identical to the
// base. Kept distinct so pipe-type-specific kinds can land later
// without a breaking rename.
export type LateralSegmentDiagnosticKind = SegmentDiagnosticKindBase;
export type BranchSegmentDiagnosticKind = SegmentDiagnosticKindBase;
export type MainlineSegmentDiagnosticKind = SegmentDiagnosticKindBase;

export type LateralDiagnosticKind =
  "endpoint_not_reached" | "unlinked" | "conflicting_declarations";

export type BranchDiagnosticKind =
  | "not_inspected"
  | "endpoint_not_reached"
  | "unlinked_direct"
  | "unlinked_transitive"
  | "unlinked_rootless_chain"
  | "conflicting_declarations";

export type BuildingDiagnosticKind = "foundation_not_reached";

export type EntryDiagnosticKind = "pending_review";

/**
 * Address-flat view — prefixed so a single key set drives counts +
 * filters. `lateral_not_inspected` lives at address scope (no
 * LateralStatus exists when a mainline tap declares a lateralId
 * without an inspection).
 */
export type AddressDiagnosticKind =
  | `lateral_segment_${LateralSegmentDiagnosticKind}`
  | `branch_segment_${BranchSegmentDiagnosticKind}`
  | `lateral_${LateralDiagnosticKind}`
  | "lateral_not_inspected"
  | `branch_${BranchDiagnosticKind}`
  | `building_${BuildingDiagnosticKind}`
  | `entry_${EntryDiagnosticKind}`;

// ============================================================================
// Tap references — discovery metadata embedded inside each Status
// ============================================================================

/**
 * Mainline-declared-lateral tap reference. Lives inside
 * `LateralStatus.declaringTaps` and `MainlineSegmentStatus.taps`.
 * Describes HOW a lateral was declared — who, where, with what
 * obligation.
 */
export interface MainlineTapRef {
  id: number;
  property: PropertyRef;
  building: string | null;
  lateralId: string;
  location: number;
  /** Full / PL / NR — see `TapObligationLevel`. */
  obligationLevel: TapObligationLevel;
  /** Mainline inspection entry id that recorded this tap. */
  parentMainlineEntryId: number;
  /** `MH X → MH Y` segment key the tap was found on. */
  parentMainlineSegmentKey: string;
}

/**
 * Branch-declared tap reference. Lives inside
 * `BranchStatus.declaringTaps` and `LateralStatus.subBranchTaps[]` /
 * `BranchStatus.subBranchTaps[]`. Describes HOW a branch was declared.
 */
export interface BranchTapRef {
  id: number;
  /** Destination — where the branch physically lives. */
  property: PropertyRef;
  building: string | null;
  branchId: string;
  lateralId: string;
  location: number;
  /** The inspection that discovered this tap — lateral OR branch. */
  parentInspectionId: number;
  /** Property where the parent inspection lives. May equal
   *  `property.id` (same-address) or differ (cross-address). */
  parentPropertyId: number;
  /** Parent inspection's `building` — drives the "register another
   *  building" rule. */
  parentBuilding: string | null;
  /** `lateralKey` of the chain-root lateral. Null if chain is rootless
   *  (branch surfaces with `branch_unlinked_rootless_chain`). */
  chainRootLateralKey: string | null;
  /** Requested vs NotRequested — see `BranchTapObligationLevel`. */
  obligationLevel: BranchTapObligationLevel;
}

// ============================================================================
// Core Property + photo + access-point types
// ============================================================================

/** Minimal shape for continuation-pairing edge checks (`providesEdge`).
 *  Both per-entry segment rows and client-side `RouteSegment` satisfy this. */
export interface PairableSegment {
  elected: boolean;
  isContinuation: boolean;
  resultCode: ResultCode | null;
  qcStatus: QcStatus | null;
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
}

/**
 * Embedded per-row snapshot of the canonical Property aggregate.
 * `id` is the canonical identity (one Property per project per
 * `houseNumber + streetName` tuple). The remaining fields are the
 * display + map projection — frozen at query time, safe to render.
 */
export interface PropertyRef {
  id: number;
  houseNumber: string;
  streetName: string;
  latitude: number;
  longitude: number;
}

export interface EntryPhoto {
  id: number;
  filePath: string;
  fileName: string;
  fileSize: number;
  caption: string | null;
  category: AttachmentCategory;
  /** Drives thumb + viewer branching in the PM-side `PhotoStrip` so
   *  non-image attachments render their icon backstop. */
  fileType: FileType;
  // Capture metadata — see docs/entry/photo-capture.md. Lives on the
  // ImageMetadata sidecar relation since the Attachment refactor;
  // null when the attachment is not an image (or metadata not loaded).
  imageMetadata: {
    latitude: number | null;
    longitude: number | null;
    gpsAccuracy: number | null;
    heading: number | null;
    headingAccuracy: number | null;
    pitch: number | null;
    capturedAt: Date | string;
    captureSource: CaptureSource;
  } | null;
}

// ============================================================================
// Per-entry row types (plain data, NOT Status objects)
//
// Type aliases today — identical shapes — so pipe-type-specific fields
// can land without a breaking rename.
// ============================================================================

export interface SegmentEntryBase {
  id: number;
  submissionId: number;
  pipeSystem: PipeSystem | null;
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
  distance: number | null;
  resultCode: ResultCode | null;
  qcStatus: QcStatus | null;
  isContinuation: boolean;
  /** Surface-only inspection — no crawler or push camera was run.
   *  PM-side review surfaces this so a `success` entry can be read in
   *  the right confidence band. See docs/entry/visual-inspection-mode.md. */
  visualOnly: boolean;
  /**
   * Canonical-run flag. Computed once during query-layer construction
   * by picking the newest `createdAt` within each scope bucket.
   */
  elected: boolean;
  /** Entry creation timestamp — drives the election derivation. */
  createdAt: Date;
  /** Direction the operator physically drove the crawler from. */
  direction: Direction | null;
  operatorName: string;
  date: Date;
  notes: string | null;
  /** Attachments on this entry (photos + any other slot uploads). */
  attachments: EntryPhoto[];
}

export type LateralSegment = SegmentEntryBase;
export type BranchSegment = SegmentEntryBase;
export type MainlineSegment = SegmentEntryBase;

// ============================================================================
// Segment statuses — each a Status<V, K> over a physical segment group
// ============================================================================

export interface LateralSegmentStatus extends Status<
  LateralSegmentVerdict,
  LateralSegmentDiagnosticKind
> {
  /** Normalized directional key: `fromType:fromId → toType:toId`. */
  key: string;
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
  pipeSystem: PipeSystem | null;
  /** Best distance across all entries for this segment. */
  distance: number;
  /** Individual inspection-entry rows. */
  entries: LateralSegment[];
  /** Propagated from parent LateralStatus for self-contained evaluation.
   *  Mainline obligation flowing down — strictest is `full`, then
   *  `pl`, then `nr` (see `strictestMainlineObligation`). */
  obligationLevel: TapObligationLevel;
}

export interface BranchSegmentStatus extends Status<
  BranchSegmentVerdict,
  BranchSegmentDiagnosticKind
> {
  key: string;
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
  pipeSystem: PipeSystem | null;
  distance: number;
  entries: BranchSegment[];
  /** Propagated from parent BranchStatus. Requested vs NotRequested. */
  obligationLevel: BranchTapObligationLevel;
}

export interface MainlineSegmentStatus extends Status<
  MainlineSegmentVerdict,
  MainlineSegmentDiagnosticKind
> {
  key: string;
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
  pipeSystem: PipeSystem | null;
  distance: number;
  entries: MainlineSegment[];
  /** Taps discovered on entries in this segment — each declares a
   *  lateral at its destination. */
  taps: MainlineTapRef[];
}

// ============================================================================
// LateralStatus + BranchStatus — Status<V, K> + declaring/sub taps
// ============================================================================

export interface LateralStatus extends Status<LateralVerdict, LateralDiagnosticKind> {
  /** Composite key: `${property.id}|${lateralId}` — unique per project. */
  key: string;
  property: PropertyRef;
  building: string | null;
  lateralId: string;
  totalDistance: number;
  segments: LateralSegmentStatus[];
  /** Mainline taps that declared this lateral. Normally 1; >1 = conflicting. */
  declaringTaps: MainlineTapRef[];
  /** Sub-branches tee'd directly off this lateral (not chain-walked). */
  subBranchTaps: BranchTapRef[];
  /** Strictest across declaringTaps — `full` wins over `pl` wins over
   *  `nr`. See `strictestMainlineObligation` for the rank function. */
  obligationLevel: TapObligationLevel;
}

export interface BranchStatus extends Status<BranchVerdict, BranchDiagnosticKind> {
  /** Composite key: `${property.id}|${lateralId}|${branchId}`. */
  key: string;
  /** Destination — where the branch physically lives. */
  property: PropertyRef;
  lateralId: string;
  branchId: string;
  totalDistance: number;
  segments: BranchSegmentStatus[];
  /** Parent taps declaring this branch. Normally 1; >1 = conflicting;
   *  0 = unlinked (direct unlinkage). */
  declaringTaps: BranchTapRef[];
  /** Sub-branches tee'd directly off this branch inspection. */
  subBranchTaps: BranchTapRef[];
  /** Strictest across declaringTaps — Requested wins over NotRequested. */
  obligationLevel: BranchTapObligationLevel;
}

// ============================================================================
// Building + Address
// ============================================================================

export interface BuildingStatus {
  name: string | null;
  hasF: boolean;
}

export interface AddressStatus extends Status<AddressVerdict, AddressDiagnosticKind> {
  property: PropertyRef;
  // Structural — every pipe at this address. Both are identity-level
  // Status objects; declaring-tap info lives inside each via declaringTaps[].
  // Unlinked is a verdict, not a collection — unlinked children sit here
  // with status === "unlinked".
  laterals: LateralStatus[];
  branches: BranchStatus[];
  /** Buildings registered at this address with per-building F status. */
  buildings: BuildingStatus[];
  /** Strictest mainline-tap obligation at this address (`full` > `pl`
   *  > `nr`). Null if no mainline tap declares this address. */
  obligationLevel: TapObligationLevel | null;
}

// ============================================================================
// Project completion rollup
// ============================================================================

export interface ProjectCompletion {
  mainline: {
    total: number;
    complete: number;
    totalFt: number;
  };
  laterals: {
    total: number;
    complete: number;
    incomplete: number;
    notStarted: number;
    totalFt: number;
  };
  branches: {
    total: number;
    complete: number;
    totalFt: number;
  };
  /**
   * Address-granular work-completion. Denominator excludes NR
   * addresses entirely (they're out of scope). Numerator counts
   * in-scope addresses with `status === "complete"`.
   */
  addresses: {
    total: number;
    complete: number;
    unlinked: number;
    conflicted: number;
    pendingReview: number;
    completionPct: number;
  };
  /**
   * Overall completion percentage combining in-scope addresses and
   * mainline segments. Addresses are naturally the bulk of any
   * project; mainline dilutes for unfinished mainline work.
   */
  completionPct: number;
}
