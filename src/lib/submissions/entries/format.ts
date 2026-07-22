/**
 * Display primitives over `LoadedEntry`.
 *
 * Single source of truth for "given any entry, what's its address /
 * pipe identifier / direction / result". Every consumer that renders
 * mixed-type entries (submission stats, audit history, editor list,
 * summary, detail) reads from these helpers instead of inventing
 * per-type dispatch. Type-label rendering goes through `EntryTypeLabel`
 * in `enum-metadata.ts` directly — no helper layer here.
 *
 * Cross-type primitive only — no per-type display strings, no UI
 * concerns. Higher-level format helpers compose these.
 */

import { EntryType, EntryTypeLabel } from "@/lib/enum-metadata";
import type { AccessPointType, QcStatus, ResultCode } from "@/lib/enum-metadata";
import type { LoadedEntry } from "./load";

type PropertyRef = { id: number; houseNumber: string; streetName: string };
type Direction = {
  fromType: AccessPointType;
  fromId: string;
  toType: AccessPointType;
  toId: string;
};

const ENTRY_TYPE_TO_KIND = {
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
} as const satisfies Record<EntryType, LoadedEntry["kind"]>;

/** Map an `EntryType` enum value (the discriminator on SubmissionEntry) to
 *  the string `kind` used by `LoadedEntry`. */
export function kindFromEntryType(entryType: EntryType): LoadedEntry["kind"] {
  return ENTRY_TYPE_TO_KIND[entryType];
}

const ADDRESS_BEARING_KINDS: ReadonlySet<LoadedEntry["kind"]> = new Set([
  "lateralInspection",
  "branchInspection",
  "customerAccess",
  "lateralJettingRequest",
  "branchJettingRequest",
  "lateralJetting",
  "branchJetting",
  "lateralCleaning",
  "branchCleaning",
  "lateralCleanoutRequest",
  "branchCleanoutRequest",
  "lateralCleanoutInstall",
  "branchCleanoutInstall",
  "addressNote",
]);

const INSPECTION_KINDS: ReadonlySet<LoadedEntry["kind"]> = new Set([
  "mainlineInspection",
  "lateralInspection",
  "branchInspection",
]);

/** Property snapshot if the entry is address-bearing, else null. */
export function entryProperty(loaded: LoadedEntry): PropertyRef | null {
  if (!ADDRESS_BEARING_KINDS.has(loaded.kind)) return null;
  // Every kind in ADDRESS_BEARING_KINDS includes property in its Read shape.
  return (loaded as { property: PropertyRef }).property;
}

/** Building qualifier — only inspection types carry one. NULL = the
 *  default building at this address (the unmarked common case). */
export function entryBuilding(loaded: LoadedEntry): string | null {
  if (loaded.kind === "lateralInspection" || loaded.kind === "branchInspection") {
    return loaded.building;
  }
  return null;
}

/** lateralId / branchId from whichever child carries them. */
export function entryPipeIds(loaded: LoadedEntry): {
  lateralId: string | null;
  branchId: string | null;
} {
  switch (loaded.kind) {
    case "lateralInspection":
    case "lateralJettingRequest":
    case "lateralJetting":
    case "lateralCleaning":
    case "lateralCleanoutRequest":
    case "lateralCleanoutInstall":
      return { lateralId: loaded.lateralId, branchId: null };
    case "branchInspection":
    case "branchJettingRequest":
    case "branchJetting":
    case "branchCleaning":
    case "branchCleanoutRequest":
    case "branchCleanoutInstall":
      return { lateralId: loaded.lateralId, branchId: loaded.branchId };
    default:
      return { lateralId: null, branchId: null };
  }
}

/** From→to access points for inspections + mainline action types.
 *  TrafficControlRequest uses a single access point, not a from/to pair —
 *  callers needing it should read `accessType/accessId` directly. */
export function entryDirection(loaded: LoadedEntry): Direction | null {
  switch (loaded.kind) {
    case "mainlineInspection":
    case "lateralInspection":
    case "branchInspection":
    case "mainlineJettingRequest":
    case "lateralJettingRequest":
    case "branchJettingRequest":
    case "mainlineJetting":
      return {
        fromType: loaded.fromType,
        fromId: loaded.fromId,
        toType: loaded.toType,
        toId: loaded.toId,
      };
    default:
      return null;
  }
}

/** Result code from any child that carries one (inspections + completion-style action types). */
export function entryResultCode(loaded: LoadedEntry): ResultCode | null {
  switch (loaded.kind) {
    case "mainlineInspection":
    case "lateralInspection":
    case "branchInspection":
    case "mainlineJetting":
    case "lateralJetting":
    case "branchJetting":
    case "lateralCleaning":
    case "branchCleaning":
      return loaded.resultCode;
    default:
      return null;
  }
}

/** QC status — inspection-only (PM workflow lives on inspection children). */
export function entryQcStatus(loaded: LoadedEntry): QcStatus | null {
  if (INSPECTION_KINDS.has(loaded.kind)) {
    return (loaded as { qcStatus: QcStatus | null }).qcStatus;
  }
  return null;
}

/** Inspection footage. Action types don't have a distance. */
export function entryDistance(loaded: LoadedEntry): number | null {
  if (INSPECTION_KINDS.has(loaded.kind)) {
    return (loaded as { distance: number }).distance;
  }
  return null;
}

/** Continuation flag — inspection-only. */
export function entryIsContinuation(loaded: LoadedEntry): boolean {
  if (INSPECTION_KINDS.has(loaded.kind)) {
    return (loaded as { isContinuation: boolean }).isContinuation;
  }
  return false;
}

/** Free-form reason text on action-request types. */
export function entryReason(loaded: LoadedEntry): string | null {
  switch (loaded.kind) {
    case "mainlineJettingRequest":
    case "lateralJettingRequest":
    case "branchJettingRequest":
    case "lateralCleanoutRequest":
    case "branchCleanoutRequest":
    case "trafficControlRequest":
      return loaded.reason;
    default:
      return null;
  }
}

/** Body text on note types. */
export function entryText(loaded: LoadedEntry): string | null {
  if (loaded.kind === "note" || loaded.kind === "addressNote") return loaded.text;
  return null;
}

/** Format an address with optional building qualifier:
 *  "123 Main St" or "123 Main St (Main House)". Returns "" if no property. */
export function formatAddress(
  property: { houseNumber: string; streetName: string } | null,
  building: string | null,
): string {
  if (!property) return "";
  const base = `${property.houseNumber} ${property.streetName}`;
  return building ? `${base} (${building})` : base;
}

/** Adapt a SubmissionEntry row (with typed children included) into the
 *  `LoadedEntry` discriminated-union shape that the format helpers
 *  consume. The caller's typed-child includes may be narrower than the
 *  per-type Read shapes (e.g. audit history queries select a scalar
 *  subset and skip the relation rows); the cast is safe because the
 *  format helpers only ever access the populated subset.
 *
 *  Returns `null` only when the matching typed child wasn't included
 *  in the query (or came back null because of a stale relation) —
 *  `kindFromEntryType` is total over the `EntryType` enum, so the
 *  "unknown type" branch is gone. */
type EntryRowChildren = Partial<Record<LoadedEntry["kind"], unknown>>;
export function entryRowToLoaded<T extends EntryRowChildren & { entryType: EntryType }>(
  entry: T,
): LoadedEntry | null {
  const kind = kindFromEntryType(entry.entryType);
  const child = entry[kind];
  if (!child || typeof child !== "object") return null;
  return { kind, ...child, entry } as unknown as LoadedEntry;
}

/** One-line short label for mixed-type lists (audit history, activity
 *  feeds). Discriminates on kind:
 *   - inspections: "L1 · M → F" or "L1 · B2 ↩ · F → B 1"
 *   - action types with lateral/branch: "Branch Jetting Request · L1 · B2"
 *   - bare types: just the type label
 *
 *  Type-label prefix comes from `EntryTypeLabel[entryType]` (tier-explicit
 *  Title Case). Direction formatting is delegated to the caller via
 *  `formatDirection` so this module stays free of access-point-display
 *  concerns. */
export function formatEntryShortLabel(
  loaded: LoadedEntry,
  formatDirection: (d: Direction) => string,
): string {
  const ids = entryPipeIds(loaded);
  const dir = entryDirection(loaded);
  const isInspection = INSPECTION_KINDS.has(loaded.kind);

  if (isInspection && dir) {
    const id = ids.branchId ? `${ids.lateralId} · ${ids.branchId}` : (ids.lateralId ?? "");
    const cont = entryIsContinuation(loaded) ? " ↩" : "";
    return id ? `${id}${cont} · ${formatDirection(dir)}` : formatDirection(dir);
  }

  const prefix = EntryTypeLabel[loaded.entry.entryType];
  if (ids.branchId) return `${prefix} · ${ids.lateralId} · ${ids.branchId}`;
  if (ids.lateralId) return `${prefix} · ${ids.lateralId}`;
  return prefix;
}
