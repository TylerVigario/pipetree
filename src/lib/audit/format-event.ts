/**
 * Format `Event.payload` JSONB into human-readable text for the
 * audit UI.
 *
 * Per-action payload shapes are documented in
 * `src/lib/audit/payload-schemas.ts`. This formatter branches on
 * the action and renders the payload accordingly:
 *
 *   - Lifecycle (`{}`): nothing to render — the action label IS
 *     the message.
 *   - `*_created` (`{ after: <row> }`): identifying fields from the
 *     new row.
 *   - `*_updated` (`{ before, after }`): a `key: from → to` diff
 *     computed from changed fields, with FK ids resolved via lookups.
 *   - `*_deleted` (`{ before: <row> }`): identifying fields from
 *     the deleted row.
 *   - State-machine actions: per-action format strings (see the
 *     switch).
 *
 * Designed to be defensive — payloads come from JSONB and aren't
 * runtime-validated at read time, so anything unexpected falls back
 * to a JSON truncation rather than throwing.
 */

import { EventAction } from "@/lib/enum-metadata";

export interface AuditLookups {
  projects: Record<number, string>;
  trucks: Record<number, string>;
  users: Record<number, string>;
}

const FIELD_LABELS: Record<string, string> = {
  date: "Date",
  projectId: "Project",
  truckId: "Truck",
  userId: "Operator",
  videoReceivedBy: "Video received by",
  mapUpdatedBy: "Map updated by",
  notes: "Notes",
  system: "System",
  fromType: "From",
  fromId: "From ID",
  toType: "To",
  toId: "To ID",
  direction: "Direction",
  distance: "Distance",
  resultCode: "Result",
  houseNumber: "House #",
  streetName: "Street",
  building: "Building",
  lateralId: "Lateral",
  branchId: "Branch",
  isContinuation: "Continuation",
  visualOnly: "Visual only",
  permissionRequired: "Permission required",
  entryType: "Type",
  pipeType: "Pipe",
  depthFrom: "Depth (from)",
  depthTo: "Depth (to)",
  reason: "Reason",
  method: "Method",
  passes: "Passes",
  qcStatus: "QC Status",
  qcNotes: "QC Notes",
  fileName: "File",
  category: "Category",
  branchTaps: "Branches",
  mainlineTaps: "Mainline taps",
};

const LOOKUP_FIELDS: Record<string, keyof AuditLookups> = {
  projectId: "projects",
  truckId: "trucks",
  userId: "users",
  videoReceivedBy: "users",
  mapUpdatedBy: "users",
};

/** Per-field equality used to detect what's changed between `before`
 *  and `after` snapshots. `Object.is` for primitives, `JSON.stringify`
 *  for arrays/objects (taps, branches use replace-all semantics, so
 *  ordered JSON match is the right grain). Same shape as the legacy
 *  formatter's `isAuditEqual` — kept consistent so the visible diff
 *  shape doesn't shift between the two readers during cutover. */
function isEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a == null || b == null) return false;
  if (typeof a !== "object" || typeof b !== "object") return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function truncate(s: string, max = 80): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 1).trimEnd() + "…";
}

function resolveValue(field: string, value: unknown, lookups?: AuditLookups): string {
  if (value === null || value === undefined) return "empty";
  if (lookups && field in LOOKUP_FIELDS && typeof value === "number") {
    return lookups[LOOKUP_FIELDS[field]][value] ?? `#${value}`;
  }
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "number") return String(value);
  if (typeof value === "string") {
    if (/^\d{4}-\d{2}-\d{2}T/.test(value)) return value.slice(0, 10);
    return value;
  }
  return JSON.stringify(value);
}

/** Compute and render the diff between two row snapshots as a
 *  single-line chip caption (`key: from → to · key2: from → to`).
 *  Delegates to `extractDiff` for the walk + scalar/relation/array
 *  policy so the string-form and structured-form views stay in
 *  lockstep. Long values get truncated so the line stays scannable
 *  in the chip caption — the structured renderer handles long
 *  fields differently (wrap + monospace), but a chip caption is
 *  one line at most. */
function renderDiff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  lookups?: AuditLookups,
): string {
  return extractDiff(before, after, lookups)
    .map((entry) => {
      const fromStr = entry.isLong ? truncate(entry.before, 40) : entry.before;
      const toStr = entry.isLong ? truncate(entry.after, 40) : entry.after;
      return `${entry.label}: ${fromStr} → ${toStr}`;
    })
    .join(" · ");
}

/** Keys to skip at any depth when extracting a snapshot or diff:
 *  tracking columns (id, timestamps), parent FK columns whose
 *  context is already in the row's position in the timeline +
 *  entry header (submissionId, draftId), and actor-mirror columns
 *  (addedById captures the same user as the Event row's actorUserId
 *  — rendering it would duplicate the actor display).
 *
 *  Note: `propertyId` is NOT in this set. Earlier versions skipped
 *  it because the only event using propertyId was the collaborator
 *  add/remove (where propertyId never appears), but for inspection
 *  rows the address IS the content of the entry. Address changes
 *  must surface. */
const SKIP_KEYS = new Set(["id", "createdAt", "updatedAt", "submissionId", "draftId", "addedById"]);

/** Relations whose changes emit their OWN audit events — skip them
 *  in the parent's diff to avoid double-reporting. The original
 *  motivation: an `attachment_uploaded` event already exists in
 *  the audit stream alongside any `submission_entry_updated` that
 *  happens to bump `attachments[]`; we don't want both telling
 *  the same story. The rest of the row's relations (entry, taps,
 *  property) have NO separate audit events and SHOULD be walked
 *  into so the user-visible changes there surface. */
const RELATIONS_WITH_OWN_AUDITS = new Set(["attachments"]);

/** Heuristic for "is this an object we should walk into vs treat
 *  as an opaque value." Dates and null are not walkable; arrays
 *  get special-cased handling; plain objects do. */
function isWalkableObject(value: unknown): value is Record<string, unknown> {
  if (value === null || value === undefined) return false;
  if (typeof value !== "object") return false;
  if (Array.isArray(value)) return false;
  // Date instances round-trip through JSON as strings before
  // landing in the payload, but stay defensive for prerelease
  // / dev paths that might skip serialization.
  if (value instanceof Date) return false;
  return true;
}

function isArrayValue(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

/** One field-value pair from a payload snapshot, post-label-resolution
 *  and post-FK-lookup. The rich history renderer consumes these for
 *  create / delete display. */
export interface SnapshotEntry {
  field: string;
  label: string;
  /** Pre-resolved display value. Lookups (project/truck/user name)
   *  + bool-to-yes/no + date trimming all already applied. */
  value: string;
  /** Long-form fields (notes, qcNotes, reason) — render with truncate +
   *  wrap rather than as single-line chips. */
  isLong: boolean;
}

/** One changed field from a before/after pair, post-resolution. The
 *  rich history renderer pairs this into a strikethrough + highlight
 *  visual. */
export interface DiffEntry {
  field: string;
  label: string;
  before: string;
  after: string;
  isLong: boolean;
}

/** Discriminated union describing how the rich history renderer
 *  should display an event's payload.
 *
 *   - `snapshot`: render each entry as `<Label>: <value>` lines.
 *     Used for *_created and *_deleted actions.
 *   - `diff`: render each entry as a visual before/after pair.
 *     Used for *_updated actions.
 *   - `state`: a single text line. Used for state-machine actions
 *     (accepted, rejected, video_received, map_updated, reordered)
 *     where the message is action-specific and structurally trivial.
 *   - `empty`: nothing to render — the action label IS the message.
 *     Used for lifecycle actions (`{}` payload).
 */
export type PayloadDisplay =
  | { kind: "snapshot"; entries: SnapshotEntry[] }
  | { kind: "diff"; entries: DiffEntry[] }
  | { kind: "state"; text: string }
  | { kind: "empty" };

const LONG_FIELDS = new Set(["notes", "qcNotes", "reason"]);

/** Count summary for arrays whose elements aren't tap-shaped — the
 *  fallback when `tapDescriptors` can't describe them per-element. */
function summarizeArray(value: unknown[]): string {
  return value.length === 1 ? "1 entry" : `${value.length} entries`;
}

/** A short, audit-readable descriptor for a tap row: pipe id + footage
 *  ("L1 @ 28.4ft", "L1/B2 @ 28.4ft"). The descriptor doubles as the tap's
 *  identity for the per-element diff — a tap whose footage moved reads as
 *  the old descriptor removed + the new one added. Returns null when the
 *  element isn't tap-shaped (no numeric `location`), so callers fall back
 *  to a count summary. */
function tapDescriptor(el: unknown): string | null {
  if (!isWalkableObject(el)) return null;
  const location = typeof el.location === "number" ? el.location : null;
  if (location === null) return null;
  const lateralId = typeof el.lateralId === "string" ? el.lateralId : null;
  const branchId = typeof el.branchId === "string" ? el.branchId : null;
  const pipe = branchId ? `${lateralId ?? "L1"}/${branchId}` : (lateralId ?? "tap");
  return `${pipe} @ ${location}ft`;
}

/** Describe every element as a tap descriptor, or null if ANY element
 *  isn't tap-shaped (caller falls back to the count summary). */
function tapDescriptors(value: unknown[]): string[] | null {
  const out: string[] = [];
  for (const el of value) {
    const d = tapDescriptor(el);
    if (d === null) return null;
    out.push(d);
  }
  return out;
}

/** Convert a row snapshot into ordered (label, value) pairs. Walks
 *  recursively into nested objects with dot-path keys; arrays
 *  collapse to a count summary; relations whose changes emit their
 *  own audit events (attachments, etc.) are skipped to avoid
 *  double-reporting in the timeline. Preserves key insertion order
 *  so the UI displays fields in payload order. */
function extractSnapshot(
  row: Record<string, unknown>,
  lookups?: AuditLookups,
  pathPrefix = "",
): SnapshotEntry[] {
  const out: SnapshotEntry[] = [];
  for (const key of Object.keys(row)) {
    if (SKIP_KEYS.has(key)) continue;
    if (RELATIONS_WITH_OWN_AUDITS.has(key)) continue;
    const value = row[key];
    if (value === null || value === undefined) continue;
    const fullPath = pathPrefix ? `${pathPrefix}.${key}` : key;
    if (isWalkableObject(value)) {
      out.push(...extractSnapshot(value, lookups, fullPath));
      continue;
    }
    if (isArrayValue(value)) {
      if (value.length === 0) continue;
      const descriptors = tapDescriptors(value);
      out.push({
        field: fullPath,
        label: FIELD_LABELS[key] ?? key,
        value: descriptors ? descriptors.join(", ") : summarizeArray(value),
        isLong: descriptors !== null,
      });
      continue;
    }
    out.push({
      field: fullPath,
      label: FIELD_LABELS[key] ?? key,
      value: resolveValue(key, value, lookups),
      isLong: LONG_FIELDS.has(key),
    });
  }
  return out;
}

/** Convert a before/after pair into ordered (label, before, after)
 *  pairs for the visual diff. Walks recursively into nested objects
 *  with dot-path keys; arrays collapse to a count summary (with
 *  "modified" suffix when length is stable but contents differ);
 *  relations with their own audit events are skipped (see
 *  RELATIONS_WITH_OWN_AUDITS). */
function extractDiff(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  lookups?: AuditLookups,
  pathPrefix = "",
): DiffEntry[] {
  const out: DiffEntry[] = [];
  for (const key of Object.keys(after)) {
    if (SKIP_KEYS.has(key)) continue;
    if (RELATIONS_WITH_OWN_AUDITS.has(key)) continue;
    const beforeVal = before[key];
    const afterVal = after[key];
    if (isEqual(beforeVal, afterVal)) continue;

    const fullPath = pathPrefix ? `${pathPrefix}.${key}` : key;

    // Arrays. Tap relations (mainlineTaps / branchTaps) get a per-element
    // diff so the operator sees WHICH taps changed: each tap's
    // "pipe @ footage" descriptor is its identity, so the change is the set
    // difference — only removed taps land in `before`, only added taps in
    // `after`, and a moved tap reads as old-removed + new-added. Arrays
    // whose elements aren't tap-shaped fall back to a count summary.
    if (isArrayValue(beforeVal) || isArrayValue(afterVal)) {
      const beforeArr = isArrayValue(beforeVal) ? beforeVal : [];
      const afterArr = isArrayValue(afterVal) ? afterVal : [];
      // null/undefined ↔ [] isn't a meaningful change — both sides
      // mean "no entries". isEqual returns false for these (typeof
      // mismatch), so we filter here.
      if (beforeArr.length === 0 && afterArr.length === 0) continue;

      const beforeD = tapDescriptors(beforeArr);
      const afterD = tapDescriptors(afterArr);
      if (beforeD && afterD) {
        const afterSet = new Set(afterD);
        const beforeSet = new Set(beforeD);
        const removed = beforeD.filter((d) => !afterSet.has(d));
        const added = afterD.filter((d) => !beforeSet.has(d));
        if (removed.length > 0 || added.length > 0) {
          out.push({
            field: fullPath,
            label: FIELD_LABELS[key] ?? key,
            before: removed.length > 0 ? removed.join(", ") : "(none)",
            after: added.length > 0 ? added.join(", ") : "(none)",
            isLong: true,
          });
          continue;
        }
        // Descriptors identical on both sides (reorder / obligation-only
        // edit) — fall through to the count summary so the edit still
        // surfaces as "(modified)" rather than vanishing.
      }

      // "(modified)" only when both sides are real arrays of the
      // same non-zero length; coerced sides (null/undefined) are
      // length changes, not content changes.
      const bothArrays = isArrayValue(beforeVal) && isArrayValue(afterVal);
      const sameLengthModified =
        bothArrays && beforeArr.length === afterArr.length && beforeArr.length > 0;
      const afterStr = sameLengthModified
        ? `${summarizeArray(afterArr)} (modified)`
        : summarizeArray(afterArr);
      out.push({
        field: fullPath,
        label: FIELD_LABELS[key] ?? key,
        before: summarizeArray(beforeArr),
        after: afterStr,
        isLong: false,
      });
      continue;
    }

    // Nested objects — recurse. Both sides walkable: descend. Only
    // one side walkable (null↔object transition): bail; surfacing
    // it as a top-line "object → null" string isn't actionable.
    if (isWalkableObject(beforeVal) && isWalkableObject(afterVal)) {
      out.push(...extractDiff(beforeVal, afterVal, lookups, fullPath));
      continue;
    }
    if (isWalkableObject(beforeVal) || isWalkableObject(afterVal)) continue;

    // Scalars
    out.push({
      field: fullPath,
      label: FIELD_LABELS[key] ?? key,
      before: resolveValue(key, beforeVal, lookups),
      after: resolveValue(key, afterVal, lookups),
      isLong: LONG_FIELDS.has(key),
    });
  }
  return out;
}

/** Structured analogue of `formatEventPayload`. Returns a
 *  discriminated union the rich history renderer can spread into
 *  visual rows (strikethrough/highlight diff, full-snapshot list)
 *  instead of a single text chip. Both surfaces share the same
 *  per-action branching + lookup resolution + scalar-only filter. */
export function describeEventPayload(
  payload: unknown,
  action: EventAction,
  lookups?: AuditLookups,
): PayloadDisplay {
  if (payload == null) return { kind: "empty" };
  const body = asRow(payload);
  if (!body) return { kind: "state", text: truncate(JSON.stringify(payload), 150) };

  // State-machine actions — same per-action shapes as formatEventPayload's
  // switch, just returned as `{kind: "state", text}` for the renderer.
  switch (action) {
    case EventAction.submission_entry_video_received:
    case EventAction.submission_entry_map_updated: {
      const completed = body.completed;
      const text = completed === true ? "completed" : completed === false ? "cleared" : "";
      return { kind: "state", text };
    }
    case EventAction.submission_entry_accepted:
    case EventAction.submission_entry_rejected: {
      const previous = body.previousQcStatus;
      const notes = body.notes;
      const parts: string[] = [];
      if (typeof previous === "string") parts.push(`from ${previous}`);
      else if (previous === null) parts.push("from (none)");
      if (typeof notes === "string" && notes.length > 0)
        parts.push(`notes: ${truncate(notes, 200)}`);
      return { kind: "state", text: parts.join(" · ") };
    }
    case EventAction.submission_entries_reordered: {
      const before = Array.isArray(body.before) ? body.before : null;
      const after = Array.isArray(body.after) ? body.after : null;
      if (!before || !after) return { kind: "empty" };
      const afterPos = new Map<number, number>();
      for (let i = 0; i < after.length; i++) {
        const row = after[i] as { id?: unknown };
        if (typeof row.id === "number") afterPos.set(row.id, i);
      }
      let moved = 0;
      for (let i = 0; i < before.length; i++) {
        const row = before[i] as { id?: unknown };
        if (typeof row.id === "number" && afterPos.get(row.id) !== i) moved++;
      }
      return {
        kind: "state",
        text: moved === 1 ? "1 entry moved" : `${moved} entries moved`,
      };
    }
  }

  // CRUD-shape actions.
  if ("before" in body && "after" in body) {
    const before = asRow(body.before);
    const after = asRow(body.after);
    if (before && after) {
      return { kind: "diff", entries: extractDiff(before, after, lookups) };
    }
    return { kind: "empty" };
  }
  if ("after" in body) {
    const after = asRow(body.after);
    if (!after) return { kind: "empty" };
    return { kind: "snapshot", entries: extractSnapshot(after, lookups) };
  }
  if ("before" in body) {
    const before = asRow(body.before);
    if (!before) return { kind: "empty" };
    return { kind: "snapshot", entries: extractSnapshot(before, lookups) };
  }

  // Lifecycle: `{}` payload — the action name IS the message.
  if (Object.keys(body).length === 0) return { kind: "empty" };

  // Fallback: anything else gets a text dump.
  return { kind: "state", text: truncate(JSON.stringify(body), 150) };
}

/** Pull a few identifying fields off a row snapshot — for created /
 *  deleted actions where the diff isn't meaningful and we just want
 *  to say "what entity is this". */
function renderRowIdentity(row: Record<string, unknown>): string {
  const parts: string[] = [];
  const pipeType = row.pipeType;
  const entryType = row.entryType;
  if (typeof pipeType === "string") parts.push(pipeType);
  else if (typeof entryType === "string") parts.push(entryType);

  const lateralId = row.lateralId;
  const branchId = row.branchId;
  if (typeof lateralId === "string" && typeof branchId === "string") {
    parts.push(`${lateralId}/${branchId}`);
  } else if (typeof lateralId === "string") {
    parts.push(lateralId);
  }

  const fileName = row.fileName;
  if (typeof fileName === "string") parts.push(fileName);

  return parts.join(" · ");
}

function asRow(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null) return null;
  return value as Record<string, unknown>;
}

/**
 * Format an `Event.payload` value for display. Returns a single
 * compact line — the chip's secondary text. Returns "" when nothing
 * meaningful is in the payload (lifecycle actions, missing fields).
 */
export function formatEventPayload(
  payload: unknown,
  action: EventAction,
  lookups?: AuditLookups,
): string {
  if (payload == null) return "";
  const body = asRow(payload);
  if (!body) return truncate(JSON.stringify(payload), 150);

  // State-machine actions with payload-specific shape.
  switch (action) {
    case EventAction.submission_entry_video_received:
    case EventAction.submission_entry_map_updated: {
      const completed = body.completed;
      return completed === true ? "completed" : completed === false ? "cleared" : "";
    }
    case EventAction.submission_entry_accepted:
    case EventAction.submission_entry_rejected: {
      const previous = body.previousQcStatus;
      const notes = body.notes;
      const parts: string[] = [];
      if (typeof previous === "string") parts.push(`from ${previous}`);
      else if (previous === null) parts.push("from (none)");
      if (typeof notes === "string" && notes.length > 0)
        parts.push(`notes: ${truncate(notes, 60)}`);
      return parts.join(" · ");
    }
    case EventAction.submission_entries_reordered: {
      const before = Array.isArray(body.before) ? body.before : null;
      const after = Array.isArray(body.after) ? body.after : null;
      if (!before || !after) return "";
      // Count entries whose position changed between the two arrays.
      const afterPos = new Map<number, number>();
      for (let i = 0; i < after.length; i++) {
        const row = after[i] as { id?: unknown };
        if (typeof row.id === "number") afterPos.set(row.id, i);
      }
      let moved = 0;
      for (let i = 0; i < before.length; i++) {
        const row = before[i] as { id?: unknown };
        if (typeof row.id === "number" && afterPos.get(row.id) !== i) moved++;
      }
      return moved === 1 ? "1 entry moved" : `${moved} entries moved`;
    }
  }

  // CRUD-shape actions.
  if ("before" in body && "after" in body) {
    const before = asRow(body.before);
    const after = asRow(body.after);
    if (before && after) return renderDiff(before, after, lookups);
    return "";
  }
  if ("after" in body) {
    const after = asRow(body.after);
    return after ? renderRowIdentity(after) : "";
  }
  if ("before" in body) {
    const before = asRow(body.before);
    return before ? renderRowIdentity(before) : "";
  }

  // Lifecycle: `{}` — the action name IS the message; nothing to render.
  if (Object.keys(body).length === 0) return "";

  // Fallback: anything else gets a JSON dump.
  return truncate(JSON.stringify(body), 150);
}
