/**
 * Closed-set enum metadata. Co-located with the Prisma-generated enums
 * — for every closed dev-controlled set, this file owns:
 *
 *  - Re-exports of the Prisma enum (one import surface for the app).
 *  - Display labels (`satisfies Record<EnumName, string>` for
 *    compile-time completeness).
 *  - Behavioral metadata that used to live as columns on a dropped
 *    lookup table (e.g. `AccessPointTypeMeta`, `AttachmentCategoryMeta`).
 *  - Dev-policy maps that used to live as join-table rows.
 *
 * Each closed-set family lands here as it converts (one PR per family).
 * New consumers should import the enum + its label map from
 * here rather than reaching into `@generated/prisma/enums` directly.
 *
 * Pattern (per enum):
 *   import { X } from "@generated/prisma/enums";
 *   export { X };
 *   export const XLabel = { ... } as const satisfies Record<X, string>;
 */

import {
  AccessOutcome,
  AccessPointType,
  AttachmentCategory,
  BranchTapObligationLevel,
  CaptureSource,
  CleaningMethod,
  Direction,
  EntryType,
  EventAction,
  EventActorSource,
  EventTargetType,
  FileType,
  NotificationChannel,
  NozzleHead,
  PipeSystem,
  PipeType,
  QcStatus,
  ResultCode,
  ScheduledNotificationType,
  SubmissionStatus,
  SurfaceType,
  TapObligationLevel,
  UserRole,
} from "@generated/prisma/enums";

export {
  AccessOutcome,
  AccessPointType,
  AttachmentCategory,
  BranchTapObligationLevel,
  CaptureSource,
  CleaningMethod,
  Direction,
  EntryType,
  EventAction,
  EventActorSource,
  EventTargetType,
  FileType,
  NotificationChannel,
  NozzleHead,
  PipeSystem,
  PipeType,
  QcStatus,
  ResultCode,
  ScheduledNotificationType,
  SubmissionStatus,
  SurfaceType,
  TapObligationLevel,
  UserRole,
};

/** Display labels for the 20 typed entries. Entry type IS the pipe
 *  tier post-CTI, so the label encodes the tier directly. */
export const EntryTypeLabel = {
  [EntryType.mainline_inspection]: "Mainline Inspection",
  [EntryType.lateral_inspection]: "Lateral Inspection",
  [EntryType.branch_inspection]: "Branch Inspection",
  [EntryType.customer_access]: "Customer Access",
  [EntryType.mainline_jetting_request]: "Mainline Jetting Request",
  [EntryType.lateral_jetting_request]: "Lateral Jetting Request",
  [EntryType.branch_jetting_request]: "Branch Jetting Request",
  [EntryType.mainline_jetting]: "Mainline Jetting",
  [EntryType.lateral_jetting]: "Lateral Jetting",
  [EntryType.branch_jetting]: "Branch Jetting",
  [EntryType.lateral_cleaning]: "Lateral Cleaning",
  [EntryType.branch_cleaning]: "Branch Cleaning",
  [EntryType.lateral_cleanout_request]: "Lateral Cleanout Request",
  [EntryType.branch_cleanout_request]: "Branch Cleanout Request",
  [EntryType.lateral_cleanout_install]: "Lateral Cleanout Install",
  [EntryType.branch_cleanout_install]: "Branch Cleanout Install",
  [EntryType.traffic_control_request]: "TC Request",
  [EntryType.repair_request]: "Repair Request",
  [EntryType.note]: "Note",
  [EntryType.address_note]: "Address Note",
} as const satisfies Record<EntryType, string>;

/** Tier-collapsed grouping per entry type. Lets readers ask "what
 *  kind of action is this, ignoring the pipe tier?" via
 *  `EntryTypeMeta[t].category === "inspection"`. Tier-bearing actions
 *  (inspection / jetting_request / jetting / cleaning / cleanout_request
 *  / cleanout_install) collapse multiple tier-explicit `EntryType`
 *  values onto one category; tier-singletons (customer_access,
 *  traffic_control_request, repair_request, note, address_note)
 *  carry their own. */
export type EntryTypeCategory =
  | "inspection"
  | "customer_access"
  | "jetting_request"
  | "jetting"
  | "cleaning"
  | "cleanout_request"
  | "cleanout_install"
  | "traffic_control_request"
  | "repair_request"
  | "note"
  | "address_note";

export const EntryTypeMeta = {
  [EntryType.mainline_inspection]: { category: "inspection" },
  [EntryType.lateral_inspection]: { category: "inspection" },
  [EntryType.branch_inspection]: { category: "inspection" },
  [EntryType.customer_access]: { category: "customer_access" },
  [EntryType.mainline_jetting_request]: { category: "jetting_request" },
  [EntryType.lateral_jetting_request]: { category: "jetting_request" },
  [EntryType.branch_jetting_request]: { category: "jetting_request" },
  [EntryType.mainline_jetting]: { category: "jetting" },
  [EntryType.lateral_jetting]: { category: "jetting" },
  [EntryType.branch_jetting]: { category: "jetting" },
  [EntryType.lateral_cleaning]: { category: "cleaning" },
  [EntryType.branch_cleaning]: { category: "cleaning" },
  [EntryType.lateral_cleanout_request]: { category: "cleanout_request" },
  [EntryType.branch_cleanout_request]: { category: "cleanout_request" },
  [EntryType.lateral_cleanout_install]: { category: "cleanout_install" },
  [EntryType.branch_cleanout_install]: { category: "cleanout_install" },
  [EntryType.traffic_control_request]: { category: "traffic_control_request" },
  [EntryType.repair_request]: { category: "repair_request" },
  [EntryType.note]: { category: "note" },
  [EntryType.address_note]: { category: "address_note" },
} as const satisfies Record<EntryType, { category: EntryTypeCategory }>;

/** Entry-type values whose category matches. Computed on demand —
 *  cheap (20 entries). Use for Prisma `entryType: { in: ... }`
 *  filters and dashboard rollups that need a flat list. */
export function entryTypesByCategory(category: EntryTypeCategory): EntryType[] {
  return (Object.keys(EntryTypeMeta) as EntryType[]).filter(
    (t) => EntryTypeMeta[t].category === category,
  );
}

export const SubmissionStatusLabel = {
  [SubmissionStatus.draft]: "Draft",
  [SubmissionStatus.submitted]: "Submitted",
  [SubmissionStatus.archived]: "Archived",
} as const satisfies Record<SubmissionStatus, string>;

export const ScheduledNotificationTypeLabel = {
  [ScheduledNotificationType.warning_reminder]: "Warning reminder",
  [ScheduledNotificationType.late_notification]: "Late notification",
} as const satisfies Record<ScheduledNotificationType, string>;

export const NotificationChannelLabel = {
  [NotificationChannel.email]: "Email",
} as const satisfies Record<NotificationChannel, string>;

export const UserRoleLabel = {
  [UserRole.admin]: "Admin",
  [UserRole.manager]: "Manager",
  [UserRole.operator]: "Operator",
} as const satisfies Record<UserRole, string>;

export const CaptureSourceLabel = {
  [CaptureSource.camera]: "Camera",
  [CaptureSource.library]: "Library",
} as const satisfies Record<CaptureSource, string>;

/**
 * Display label for `EventAction` enum values. Stored values are
 * underscore-separated (`submission_locked`); display is dotted
 * (`submission.locked`) — the audit page renders via this map, logs
 * format via this map, OpenAPI surfaces via this map. Storage stays
 * canonical, display is convention. See docs/platform/audit.md
 * "Event shape" + "Rules — no shape adapters."
 */
export const EventActionLabel = {
  [EventAction.submission_created]: "submission.created",
  [EventAction.submission_updated]: "submission.updated",
  [EventAction.submission_submitted]: "submission.submitted",
  [EventAction.submission_locked]: "submission.locked",
  [EventAction.submission_unlocked]: "submission.unlocked",
  [EventAction.submission_archived]: "submission.archived",
  [EventAction.submission_unarchived]: "submission.unarchived",
  [EventAction.submission_entries_reordered]: "submission.entries_reordered",
  [EventAction.submission_collaborator_added]: "submission.collaborator_added",
  [EventAction.submission_collaborator_removed]: "submission.collaborator_removed",
  [EventAction.submission_entry_created]: "submission_entry.created",
  [EventAction.submission_entry_finalized]: "submission_entry.finalized",
  [EventAction.submission_entry_updated]: "submission_entry.updated",
  [EventAction.submission_entry_deleted]: "submission_entry.deleted",
  [EventAction.submission_entry_accepted]: "submission_entry.accepted",
  [EventAction.submission_entry_rejected]: "submission_entry.rejected",
  [EventAction.submission_entry_video_received]: "submission_entry.video_received",
  [EventAction.submission_entry_map_updated]: "submission_entry.map_updated",
  [EventAction.draft_entry_created]: "draft_entry.created",
  [EventAction.draft_entry_discarded]: "draft_entry.discarded",
  [EventAction.attachment_uploaded]: "attachment.uploaded",
  [EventAction.attachment_deleted]: "attachment.deleted",
  [EventAction.user_created]: "user.created",
  [EventAction.user_updated]: "user.updated",
  [EventAction.user_role_changed]: "user.role_changed",
  [EventAction.user_activated]: "user.activated",
  [EventAction.user_deactivated]: "user.deactivated",
  [EventAction.user_password_changed]: "user.password_changed",
  [EventAction.user_session_created]: "user.session_created",
  [EventAction.user_session_ended]: "user.session_ended",
  [EventAction.truck_created]: "truck.created",
  [EventAction.truck_updated]: "truck.updated",
  [EventAction.truck_activated]: "truck.activated",
  [EventAction.truck_deactivated]: "truck.deactivated",
  [EventAction.project_created]: "project.created",
  [EventAction.project_updated]: "project.updated",
  [EventAction.service_token_created]: "service_token.created",
  [EventAction.service_token_revoked]: "service_token.revoked",
  [EventAction.share_link_created]: "share_link.created",
  [EventAction.share_link_revoked]: "share_link.revoked",
  [EventAction.settings_updated]: "settings.updated",
} as const satisfies Record<EventAction, string>;

/** Tailwind chip styling per `EventAction`. Palette: green =
 *  creation, gray = neutral edit, blue = positive lifecycle (submit /
 *  unlock / activate), amber = caution lifecycle (lock / archive /
 *  deactivate), purple = PM-state transitions, red = deletion /
 *  rejection, indigo = attachment uploads, slate = system + mechanical
 *  edits. Shared by the admin
 *  audit page and the per-submission history view. */
export const EventActionStyle = {
  [EventAction.submission_created]: "bg-green-100 text-green-700",
  [EventAction.submission_entry_created]: "bg-green-100 text-green-700",
  [EventAction.submission_entry_finalized]: "bg-green-100 text-green-700",
  [EventAction.draft_entry_created]: "bg-green-100 text-green-700",
  [EventAction.user_created]: "bg-green-100 text-green-700",
  [EventAction.truck_created]: "bg-green-100 text-green-700",
  [EventAction.project_created]: "bg-green-100 text-green-700",
  [EventAction.service_token_created]: "bg-green-100 text-green-700",
  [EventAction.share_link_created]: "bg-green-100 text-green-700",

  [EventAction.submission_updated]: "bg-gray-100 text-gray-700",
  [EventAction.submission_entry_updated]: "bg-gray-100 text-gray-700",
  [EventAction.user_updated]: "bg-gray-100 text-gray-700",
  [EventAction.truck_updated]: "bg-gray-100 text-gray-700",
  [EventAction.project_updated]: "bg-gray-100 text-gray-700",
  [EventAction.settings_updated]: "bg-gray-100 text-gray-700",

  [EventAction.submission_submitted]: "bg-blue-100 text-blue-700",
  [EventAction.submission_unlocked]: "bg-blue-100 text-blue-700",
  [EventAction.submission_unarchived]: "bg-blue-100 text-blue-700",
  [EventAction.user_activated]: "bg-blue-100 text-blue-700",
  [EventAction.truck_activated]: "bg-blue-100 text-blue-700",
  [EventAction.user_session_created]: "bg-blue-100 text-blue-700",

  [EventAction.submission_locked]: "bg-amber-100 text-amber-700",
  [EventAction.submission_archived]: "bg-amber-100 text-amber-700",
  [EventAction.user_deactivated]: "bg-amber-100 text-amber-700",
  [EventAction.truck_deactivated]: "bg-amber-100 text-amber-700",
  [EventAction.user_session_ended]: "bg-amber-100 text-amber-700",
  [EventAction.user_role_changed]: "bg-amber-100 text-amber-700",
  [EventAction.user_password_changed]: "bg-amber-100 text-amber-700",

  [EventAction.submission_entry_accepted]: "bg-purple-100 text-purple-700",
  [EventAction.submission_entry_video_received]: "bg-purple-100 text-purple-700",
  [EventAction.submission_entry_map_updated]: "bg-purple-100 text-purple-700",

  [EventAction.submission_entry_deleted]: "bg-red-100 text-red-700",
  [EventAction.submission_entry_rejected]: "bg-red-100 text-red-700",
  [EventAction.attachment_deleted]: "bg-red-100 text-red-700",
  [EventAction.draft_entry_discarded]: "bg-red-100 text-red-700",
  [EventAction.service_token_revoked]: "bg-red-100 text-red-700",
  [EventAction.share_link_revoked]: "bg-red-100 text-red-700",

  [EventAction.attachment_uploaded]: "bg-indigo-100 text-indigo-700",
  [EventAction.submission_collaborator_added]: "bg-indigo-100 text-indigo-700",

  [EventAction.submission_entries_reordered]: "bg-slate-100 text-slate-600",
  [EventAction.submission_collaborator_removed]: "bg-slate-100 text-slate-600",
} as const satisfies Record<EventAction, string>;

/**
 * Display label for `EventTargetType` enum values. Mostly used in
 * the admin audit page's filter UI ("Show only events targeting:
 * submission_entry"). One label per target type.
 */
export const EventTargetTypeLabel = {
  [EventTargetType.submission]: "Submission",
  [EventTargetType.submission_entry]: "Submission entry",
  [EventTargetType.draft_entry]: "Draft entry",
  [EventTargetType.attachment]: "Attachment",
  [EventTargetType.user]: "User",
  [EventTargetType.truck]: "Truck",
  [EventTargetType.project]: "Project",
  [EventTargetType.service_token]: "Service token",
  [EventTargetType.settings]: "Settings",
} as const satisfies Record<EventTargetType, string>;

/**
 * Display label for `EventActorSource` enum values. The audit page
 * filters and forensics views ("show me events from this token")
 * render via this map.
 */
export const EventActorSourceLabel = {
  [EventActorSource.session]: "Session",
  [EventActorSource.service_token]: "Service token",
  [EventActorSource.system]: "System",
} as const satisfies Record<EventActorSource, string>;

export const PipeTypeLabel = {
  [PipeType.mainline]: "Mainline",
  [PipeType.lateral]: "Lateral",
  [PipeType.branch]: "Branch",
} as const satisfies Record<PipeType, string>;

/** Behavioral metadata for access point types — display label,
 *  whether the code carries an instance id (MH 280 vs F), and per-pipe
 *  / per-system applicability. Iteration order matches the legacy
 *  sortOrder column so the picker UI rendering doesn't shift. */
export const AccessPointTypeMeta = {
  [AccessPointType.MH]: {
    label: "Manhole",
    requiresId: true,
    appliesToMainline: true,
    appliesToLateral: false,
    appliesToBranch: false,
    appliesToSewer: true,
    appliesToStorm: true,
  },
  [AccessPointType.CO]: {
    label: "Cleanout",
    requiresId: true,
    appliesToMainline: true,
    appliesToLateral: true,
    appliesToBranch: true,
    appliesToSewer: true,
    appliesToStorm: true,
  },
  [AccessPointType.CB]: {
    label: "Catch Basin",
    requiresId: true,
    appliesToMainline: true,
    appliesToLateral: false,
    appliesToBranch: false,
    appliesToSewer: false,
    appliesToStorm: true,
  },
  [AccessPointType.M]: {
    label: "Mainline",
    requiresId: false,
    appliesToMainline: false,
    appliesToLateral: true,
    appliesToBranch: false,
    appliesToSewer: true,
    appliesToStorm: true,
  },
  [AccessPointType.F]: {
    label: "Foundation",
    requiresId: false,
    appliesToMainline: false,
    appliesToLateral: true,
    appliesToBranch: true,
    appliesToSewer: true,
    appliesToStorm: true,
  },
  [AccessPointType.B]: {
    label: "Branch",
    requiresId: true,
    appliesToMainline: false,
    appliesToLateral: true,
    appliesToBranch: true,
    appliesToSewer: true,
    appliesToStorm: true,
  },
  [AccessPointType.PL]: {
    label: "Property Line",
    requiresId: false,
    appliesToMainline: false,
    appliesToLateral: true,
    appliesToBranch: true,
    appliesToSewer: true,
    appliesToStorm: true,
  },
  [AccessPointType.CAP]: {
    label: "Cap",
    requiresId: true,
    appliesToMainline: true,
    appliesToLateral: true,
    appliesToBranch: true,
    appliesToSewer: true,
    appliesToStorm: true,
  },
  [AccessPointType.EWZ]: {
    label: "End of Work Zone",
    requiresId: true,
    appliesToMainline: true,
    appliesToLateral: true,
    appliesToBranch: true,
    appliesToSewer: true,
    appliesToStorm: true,
  },
  [AccessPointType.RV]: {
    // Roof vent — the push-camera entry point for a roof inspection.
    // Singular per lateral in practice, so no instance id. Sewer/DWV
    // only (storm systems have no vent stacks). Its presence as a
    // from/to endpoint is the conclusive "done from the roof" signal.
    label: "Roof Vent",
    requiresId: false,
    appliesToMainline: false,
    appliesToLateral: true,
    appliesToBranch: true,
    appliesToSewer: true,
    appliesToStorm: false,
  },
} as const satisfies Record<
  AccessPointType,
  {
    label: string;
    requiresId: boolean;
    appliesToMainline: boolean;
    appliesToLateral: boolean;
    appliesToBranch: boolean;
    appliesToSewer: boolean;
    appliesToStorm: boolean;
  }
>;

/** Behavioral metadata for attachment categories — display label,
 *  description shown in the picker, and scope (submission vs entry).
 *  Submission-scope categories surface in `SubmissionAttachmentRequirements`;
 *  entry-scope categories surface in `EntryAttachmentRequirements` keyed
 *  by entry type. See docs/platform/attachments.md. */
export const AttachmentCategoryMeta = {
  // Submission scope
  [AttachmentCategory.map]: {
    label: "Map",
    description: "Project map scan or photo — required for submission.",
    scope: "submission",
  },
  [AttachmentCategory.jsa]: {
    label: "JSA",
    description: "Job Safety Analysis.",
    scope: "submission",
  },
  [AttachmentCategory.document]: {
    label: "Additional documents",
    description: "Any other supporting documents (permits, work orders, etc.).",
    scope: "submission",
  },
  [AttachmentCategory.other_submission]: {
    label: "Other",
    description: "Submission-level catch-all for files that don't fit a named category.",
    scope: "submission",
  },
  // Entry scope
  [AttachmentCategory.usa_marks]: {
    label: "USA marks",
    description: "Paint and flag marks showing buried utilities at the work location.",
    scope: "entry",
  },
  [AttachmentCategory.proposed_location]: {
    label: "Proposed location",
    description: "Where the cleanout would be installed. Show surrounding context.",
    scope: "entry",
  },
  [AttachmentCategory.install_before]: {
    label: "Before install",
    description: "Condition of the site before the cleanout was installed.",
    scope: "entry",
  },
  [AttachmentCategory.install_after]: {
    label: "After install",
    description: "The completed cleanout install.",
    scope: "entry",
  },
  [AttachmentCategory.access_point]: {
    label: "Access point",
    description: "The manhole, cleanout, or opening that will be used.",
    scope: "entry",
  },
  [AttachmentCategory.before_work]: {
    label: "Before work",
    description: "Site condition before the work was performed.",
    scope: "entry",
  },
  [AttachmentCategory.after_work]: {
    label: "After work",
    description: "Site condition after the work was completed.",
    scope: "entry",
  },
  [AttachmentCategory.property_marks]: {
    label: "Marks at property",
    description: "Paint, flags, or other marks left behind on the property for this inspection.",
    scope: "entry",
  },
  [AttachmentCategory.damaged_equipment]: {
    label: "Damaged equipment",
    description: "The equipment that needs repair, showing the damage clearly.",
    scope: "entry",
  },
  [AttachmentCategory.traffic_location]: {
    label: "Traffic control area",
    description: "The area where traffic control will be set up.",
    scope: "entry",
  },
  [AttachmentCategory.other_entry]: {
    label: "Other",
    description: "Entry-level catch-all for context photos that don't fit a typed category.",
    scope: "entry",
  },
} as const satisfies Record<
  AttachmentCategory,
  { label: string; description: string; scope: "submission" | "entry" }
>;

// ============================================================================
// AttachmentCategoryAllowedFileTypes
// ============================================================================
//
// Used to live as rows in the `AttachmentCategoryFileType` join table — "this
// category accepts these FileTypes". Pure dev policy; collapsed into a
// code-side map. Every category currently allows image + pdf; future
// video-bearing categories list `FileType.video` here. Server-side upload
// validation + client-side `<input accept="…">` derivation both read this
// map directly.
export const AttachmentCategoryAllowedFileTypes = {
  [AttachmentCategory.map]: [FileType.image, FileType.pdf],
  [AttachmentCategory.jsa]: [FileType.image, FileType.pdf],
  [AttachmentCategory.document]: [FileType.image, FileType.pdf],
  [AttachmentCategory.other_submission]: [FileType.image, FileType.pdf],
  [AttachmentCategory.usa_marks]: [FileType.image, FileType.pdf],
  [AttachmentCategory.proposed_location]: [FileType.image, FileType.pdf],
  [AttachmentCategory.install_before]: [FileType.image, FileType.pdf],
  [AttachmentCategory.install_after]: [FileType.image, FileType.pdf],
  [AttachmentCategory.access_point]: [FileType.image, FileType.pdf],
  [AttachmentCategory.before_work]: [FileType.image, FileType.pdf],
  [AttachmentCategory.after_work]: [FileType.image, FileType.pdf],
  [AttachmentCategory.property_marks]: [FileType.image, FileType.pdf],
  [AttachmentCategory.damaged_equipment]: [FileType.image, FileType.pdf],
  [AttachmentCategory.traffic_location]: [FileType.image, FileType.pdf],
  [AttachmentCategory.other_entry]: [FileType.image, FileType.pdf],
} as const satisfies Record<AttachmentCategory, readonly FileType[]>;

// ============================================================================
// AttachmentRequirement maps
// ============================================================================
//
// Used to live as rows in `AttachmentCategoryRequirement`. Two shapes:
//
//   - Submission-scope: applies to every submission ("Map required").
//   - Entry-scope: per-entry-type list ("lateral_cleanout_request requires
//     usa_marks + proposed_location").
//
// Every entry type also gets an `other_entry` slot (minCount 0, sortOrder 99)
// so the operator can attach context photos that don't fit a typed category.
// Listed explicitly per entry type for readability — no for-loop expansion
// (per the readable-seed-data discipline). The `satisfies Record<EntryType,
// ...>` enforces that every new `EntryType` value declares its requirement
// shape at compile time.

export interface AttachmentRequirement {
  category: AttachmentCategory;
  required: boolean;
  minCount: number;
  sortOrder: number;
}

export const SubmissionAttachmentRequirements: readonly AttachmentRequirement[] = [
  { category: AttachmentCategory.map, required: true, minCount: 1, sortOrder: 0 },
];

const OTHER_ENTRY_SLOT: AttachmentRequirement = {
  category: AttachmentCategory.other_entry,
  required: false,
  minCount: 0,
  sortOrder: 99,
};

export const EntryAttachmentRequirements = {
  [EntryType.mainline_inspection]: [OTHER_ENTRY_SLOT],
  [EntryType.lateral_inspection]: [
    { category: AttachmentCategory.property_marks, required: false, minCount: 0, sortOrder: 0 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.branch_inspection]: [
    { category: AttachmentCategory.property_marks, required: false, minCount: 0, sortOrder: 0 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.customer_access]: [OTHER_ENTRY_SLOT],
  [EntryType.mainline_jetting_request]: [
    { category: AttachmentCategory.access_point, required: true, minCount: 1, sortOrder: 0 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.lateral_jetting_request]: [
    { category: AttachmentCategory.access_point, required: true, minCount: 1, sortOrder: 0 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.branch_jetting_request]: [
    { category: AttachmentCategory.access_point, required: true, minCount: 1, sortOrder: 0 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.mainline_jetting]: [
    { category: AttachmentCategory.before_work, required: false, minCount: 0, sortOrder: 0 },
    { category: AttachmentCategory.after_work, required: false, minCount: 0, sortOrder: 1 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.lateral_jetting]: [
    { category: AttachmentCategory.before_work, required: false, minCount: 0, sortOrder: 0 },
    { category: AttachmentCategory.after_work, required: false, minCount: 0, sortOrder: 1 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.branch_jetting]: [
    { category: AttachmentCategory.before_work, required: false, minCount: 0, sortOrder: 0 },
    { category: AttachmentCategory.after_work, required: false, minCount: 0, sortOrder: 1 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.lateral_cleaning]: [OTHER_ENTRY_SLOT],
  [EntryType.branch_cleaning]: [OTHER_ENTRY_SLOT],
  [EntryType.lateral_cleanout_request]: [
    { category: AttachmentCategory.usa_marks, required: true, minCount: 1, sortOrder: 0 },
    { category: AttachmentCategory.proposed_location, required: true, minCount: 1, sortOrder: 1 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.branch_cleanout_request]: [
    { category: AttachmentCategory.usa_marks, required: true, minCount: 1, sortOrder: 0 },
    { category: AttachmentCategory.proposed_location, required: true, minCount: 1, sortOrder: 1 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.lateral_cleanout_install]: [
    { category: AttachmentCategory.install_before, required: true, minCount: 1, sortOrder: 0 },
    { category: AttachmentCategory.install_after, required: true, minCount: 1, sortOrder: 1 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.branch_cleanout_install]: [
    { category: AttachmentCategory.install_before, required: true, minCount: 1, sortOrder: 0 },
    { category: AttachmentCategory.install_after, required: true, minCount: 1, sortOrder: 1 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.traffic_control_request]: [
    { category: AttachmentCategory.traffic_location, required: true, minCount: 1, sortOrder: 0 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.repair_request]: [
    { category: AttachmentCategory.damaged_equipment, required: true, minCount: 1, sortOrder: 0 },
    OTHER_ENTRY_SLOT,
  ],
  [EntryType.note]: [OTHER_ENTRY_SLOT],
  [EntryType.address_note]: [OTHER_ENTRY_SLOT],
} as const satisfies Record<EntryType, readonly AttachmentRequirement[]>;

export const AccessOutcomeLabel = {
  [AccessOutcome.no_answer]: "No Answer",
  [AccessOutcome.scheduled]: "Scheduled",
  [AccessOutcome.denied]: "Denied",
  [AccessOutcome.tag_left]: "Door tag left",
} as const satisfies Record<AccessOutcome, string>;

export const FileTypeLabel = {
  [FileType.pdf]: "PDF",
  [FileType.image]: "Image",
  [FileType.video]: "Video",
} as const satisfies Record<FileType, string>;

export const DirectionLabel = {
  [Direction.upstream]: "Upstream",
  [Direction.downstream]: "Downstream",
} as const satisfies Record<Direction, string>;

export const PipeSystemLabel = {
  [PipeSystem.sewer]: "Sewer",
  [PipeSystem.storm]: "Storm",
} as const satisfies Record<PipeSystem, string>;

export const QcStatusLabel = {
  [QcStatus.flagged]: "Flagged",
  [QcStatus.rejected]: "Rejected",
  [QcStatus.accepted]: "Accepted",
} as const satisfies Record<QcStatus, string>;

/** Strictest-first iteration order: Full, then PL, then NR. Matches
 *  the former `sortOrder` column on the TapObligationLevel lookup and
 *  the rank used by `strictestMainlineObligation`. */
export const TapObligationLevelLabel = {
  [TapObligationLevel.full]: "Full",
  [TapObligationLevel.pl]: "PL",
  [TapObligationLevel.nr]: "NR",
} as const satisfies Record<TapObligationLevel, string>;

export const BranchTapObligationLevelLabel = {
  [BranchTapObligationLevel.requested]: "Requested",
  [BranchTapObligationLevel.not_requested]: "Not Requested",
} as const satisfies Record<BranchTapObligationLevel, string>;

export const CleaningMethodLabel = {
  [CleaningMethod.bladder]: "Bladder",
  [CleaningMethod.manual_rodding]: "Manual Rodding",
  [CleaningMethod.flex_shaft]: "Flex Shaft",
  [CleaningMethod.powered_rodder]: "Powered Rodder",
  [CleaningMethod.other]: "Other",
} as const satisfies Record<CleaningMethod, string>;

/** Jetting nozzle head — optional on jetting resolutions. Functional
 *  categories (not brand names); "Bottom cleaner (sled)" is the
 *  floor-riding nozzle. */
export const NozzleHeadLabel = {
  [NozzleHead.flusher]: "Flusher",
  [NozzleHead.penetrator]: "Penetrator",
  [NozzleHead.chisel]: "Chisel",
  [NozzleHead.rotary]: "Rotary",
  [NozzleHead.root_cutter]: "Root cutter",
  [NozzleHead.bottom_cleaner]: "Bottom cleaner (sled)",
} as const satisfies Record<NozzleHead, string>;

/** Inspection-context labels (mainline / lateral / branch inspections). */
export const ResultCodeLabel = {
  [ResultCode.success]: "Pass",
  [ResultCode.questionable]: "Review",
  [ResultCode.unsuccessful]: "Fail",
} as const satisfies Record<ResultCode, string>;

export const ResultCodeIcon = {
  [ResultCode.success]: "✓",
  [ResultCode.questionable]: "?",
  [ResultCode.unsuccessful]: "✗",
} as const satisfies Record<ResultCode, string>;

/** Action-context labels (jetting / cleaning). Same enum, different
 *  surface vocabulary: this describes the operator's read on their own
 *  WORK ATTEMPT — did they reach the intended point / feel they got it —
 *  NOT the pipe's efficacy, which only the follow-up inspection confirms.
 *  See docs/pipe-tree/result-code-semantics.md. */
export const ActionResultLabel = {
  [ResultCode.success]: "Clean",
  [ResultCode.questionable]: "Maybe",
  [ResultCode.unsuccessful]: "Needs more",
} as const satisfies Record<ResultCode, string>;

export const SurfaceTypeLabel = {
  [SurfaceType.dirt]: "Dirt",
  [SurfaceType.concrete]: "Concrete",
  [SurfaceType.asphalt]: "Asphalt",
  [SurfaceType.landscaping]: "Landscaping",
  [SurfaceType.other]: "Other",
} as const satisfies Record<SurfaceType, string>;
