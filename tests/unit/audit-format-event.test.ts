/**
 * Unit tests for `formatEventPayload` — the renderer that turns an
 * `Event.payload` JSONB into a one-line chip caption for the audit UI
 * (admin audit page, per-submission history sidebar, address-detail
 * activity feed).
 *
 * The renderer has to cope with rich `{before, after}` snapshots that
 * include Prisma relations (entry, property, taps[], attachments[]),
 * the various state-machine action shapes, and the
 * lifecycle / create / delete envelope variants. These tests pin the
 * core behaviors that have bitten the audit views in the past.
 */

import { describe, expect, it } from "vitest";
import { describeEventPayload, formatEventPayload } from "@/lib/audit/format-event";
import { EventAction } from "@/lib/enum-metadata";

describe("formatEventPayload — scalar-only diff filter", () => {
  it("renders scalar field changes between before/after snapshots", () => {
    const out = formatEventPayload(
      {
        before: { resultCode: "questionable", distance: 100 },
        after: { resultCode: "success", distance: 100 },
      },
      EventAction.submission_entry_updated,
    );
    expect(out).toContain("Result: questionable → success");
    expect(out).not.toContain("distance"); // unchanged, omitted
  });

  it("skips nested object relations (entry, property, etc.) — they have their own audit events", () => {
    // Reproduction of the bug Tyler hit: a mainline-tap PATCH's
    // payload included the FULL parent inspection snapshot with
    // `entry` populated as a nested object. The old formatter
    // walked into it, found before.entry.updatedAt !== after.entry.updatedAt
    // (because the entry's updatedAt bumped on save), then stringified
    // the entire entry as JSON — producing a chip caption with
    // hundreds of characters of unreadable JSON.
    const out = formatEventPayload(
      {
        before: {
          toType: "PL",
          toId: null,
          entry: {
            id: 197,
            updatedAt: "2026-03-24T03:40:32.219Z",
            entryType: "lateral_inspection",
            attachments: [],
          },
          property: { houseNumber: "123", streetName: "Main" },
        },
        after: {
          toType: "EWZ",
          toId: 1,
          entry: {
            id: 197,
            updatedAt: "2026-05-25T05:30:17.636Z", // bumped — would have surfaced
            entryType: "lateral_inspection",
            attachments: [{ id: 5 }], // also changed — relation noise
          },
          property: { houseNumber: "123", streetName: "Main" },
        },
      },
      EventAction.submission_entry_updated,
    );
    // Scalars render.
    expect(out).toContain("To: PL → EWZ");
    expect(out).toContain("To ID");
    // Relations are entirely absent — no JSON dump leaks through.
    expect(out).not.toContain("entry:");
    expect(out).not.toContain("{");
    expect(out).not.toContain("attachments");
    expect(out).not.toContain("property");
  });

  it("skips array fields (relation collections like attachments[], taps[])", () => {
    const out = formatEventPayload(
      {
        before: { notes: "old", attachments: [] },
        after: { notes: "new", attachments: [{ id: 1 }, { id: 2 }] },
      },
      EventAction.submission_entry_updated,
    );
    expect(out).toContain("Notes: old → new");
    expect(out).not.toContain("attachments");
    expect(out).not.toContain("[");
  });

  it("skips id / createdAt / updatedAt tracking columns", () => {
    const out = formatEventPayload(
      {
        before: {
          id: 1,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
          notes: "before",
        },
        after: {
          id: 1,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-05-25T00:00:00Z",
          notes: "after",
        },
      },
      EventAction.submission_entry_updated,
    );
    expect(out).toBe("Notes: before → after");
  });

  it("handles relation-side asymmetry — null on one side, populated on the other", () => {
    // Populated → null and null → populated both bail out cleanly,
    // not just relation → relation. Otherwise `isRelation(beforeVal)`
    // would be true but `isRelation(afterVal)` false (or vice
    // versa), and the original buggy path would still trigger.
    const out = formatEventPayload(
      {
        before: { entry: { id: 1 }, notes: "unchanged" },
        after: { entry: null, notes: "unchanged" },
      },
      EventAction.submission_entry_updated,
    );
    expect(out).toBe("");
  });
});

describe("formatEventPayload — state-machine actions", () => {
  it("renders accept with previousQcStatus + notes", () => {
    const out = formatEventPayload(
      { previousQcStatus: "questionable", notes: "verified" },
      EventAction.submission_entry_accepted,
    );
    expect(out).toContain("from questionable");
    expect(out).toContain("notes: verified");
  });

  it("renders video_received with completed flag", () => {
    expect(
      formatEventPayload({ completed: true }, EventAction.submission_entry_video_received),
    ).toBe("completed");
    expect(
      formatEventPayload({ completed: false }, EventAction.submission_entry_video_received),
    ).toBe("cleared");
  });

  it("renders reorder with movement count", () => {
    const out = formatEventPayload(
      {
        before: [
          { id: 1, sortOrder: 0 },
          { id: 2, sortOrder: 1 },
          { id: 3, sortOrder: 2 },
        ],
        after: [
          { id: 3, sortOrder: 0 },
          { id: 1, sortOrder: 1 },
          { id: 2, sortOrder: 2 },
        ],
      },
      EventAction.submission_entries_reordered,
    );
    expect(out).toBe("3 entries moved");
  });
});

describe("formatEventPayload — envelope variants", () => {
  it("returns empty string for lifecycle payloads ({} — action name carries meaning)", () => {
    expect(formatEventPayload({}, EventAction.submission_locked)).toBe("");
    expect(formatEventPayload({}, EventAction.submission_submitted)).toBe("");
  });

  it("returns empty string for null/undefined payload", () => {
    expect(formatEventPayload(null, EventAction.submission_locked)).toBe("");
    expect(formatEventPayload(undefined, EventAction.submission_locked)).toBe("");
  });
});

describe("describeEventPayload — structured analogue for rich rendering", () => {
  it("returns kind=diff with per-field entries for *_updated", () => {
    const out = describeEventPayload(
      {
        before: { resultCode: "questionable", distance: 100, notes: "old" },
        after: { resultCode: "success", distance: 100, notes: "new" },
      },
      EventAction.submission_entry_updated,
    );
    expect(out.kind).toBe("diff");
    if (out.kind !== "diff") throw new Error("type narrow");
    // distance unchanged → omitted; resultCode + notes changed → included
    expect(out.entries.map((e) => e.field)).toEqual(["resultCode", "notes"]);
    const result = out.entries.find((e) => e.field === "resultCode");
    expect(result?.label).toBe("Result");
    expect(result?.before).toBe("questionable");
    expect(result?.after).toBe("success");
    const notes = out.entries.find((e) => e.field === "notes");
    expect(notes?.isLong).toBe(true);
  });

  it("walks into nested objects — entry.notes change surfaces with dot-path key", () => {
    // Pre-fix bug: extractDiff treated `entry` as a relation and
    // skipped it entirely, so notes-only updates (notes lives on
    // SubmissionEntry, surfaced as `before.entry.notes`) showed as
    // an empty diff. Now nested objects are walked.
    const out = describeEventPayload(
      {
        before: {
          distance: 50,
          entry: { id: 1, notes: "old note", entryType: "lateral_inspection" },
        },
        after: {
          distance: 50,
          entry: { id: 1, notes: "new note", entryType: "lateral_inspection" },
        },
      },
      EventAction.submission_entry_updated,
    );
    expect(out.kind).toBe("diff");
    if (out.kind !== "diff") throw new Error("type narrow");
    expect(out.entries.map((e) => e.field)).toEqual(["entry.notes"]);
    expect(out.entries[0].label).toBe("Notes");
    expect(out.entries[0].before).toBe("old note");
    expect(out.entries[0].after).toBe("new note");
    expect(out.entries[0].isLong).toBe(true);
  });

  it("surfaces propertyId changes — address re-pointing is meaningful content", () => {
    // Pre-fix bug: propertyId was in the global SKIP_FIELDS for
    // collaborator-event reasons; for inspection rows the address
    // IS the content, so re-pointing must surface.
    const out = describeEventPayload(
      {
        before: { propertyId: 12, distance: 50 },
        after: { propertyId: 99, distance: 50 },
      },
      EventAction.submission_entry_updated,
    );
    expect(out.kind).toBe("diff");
    if (out.kind !== "diff") throw new Error("type narrow");
    expect(out.entries.map((e) => e.field)).toEqual(["propertyId"]);
    expect(out.entries[0].before).toBe("12");
    expect(out.entries[0].after).toBe("99");
  });

  it("skips attachments relation — has its own attachment_uploaded audit events", () => {
    // The pre-fix global "skip all relations" was too broad. We've
    // narrowed it to a specific allowlist of relations whose
    // changes audit independently. Attachments are the canonical
    // case — they emit their own attachment_uploaded /
    // attachment_deleted events, so the parent's update line
    // shouldn't double-report them.
    const out = describeEventPayload(
      {
        before: { distance: 50, attachments: [{ id: 1 }] },
        after: { distance: 75, attachments: [{ id: 1 }, { id: 2 }] },
      },
      EventAction.submission_entry_updated,
    );
    expect(out.kind).toBe("diff");
    if (out.kind !== "diff") throw new Error("type narrow");
    // distance changed → surfaces; attachments grew but doesn't surface here
    expect(out.entries.map((e) => e.field)).toEqual(["distance"]);
  });

  it("surfaces array length changes — branchTaps gaining a row shows up as count diff", () => {
    const out = describeEventPayload(
      {
        before: {
          entry: { id: 1, branchTaps: [{ id: 1 }, { id: 2 }] },
        },
        after: {
          entry: { id: 1, branchTaps: [{ id: 1 }, { id: 2 }, { id: 3 }] },
        },
      },
      EventAction.submission_entry_updated,
    );
    expect(out.kind).toBe("diff");
    if (out.kind !== "diff") throw new Error("type narrow");
    expect(out.entries.map((e) => e.field)).toEqual(["entry.branchTaps"]);
    expect(out.entries[0].label).toBe("Branches");
    expect(out.entries[0].before).toBe("2 entries");
    expect(out.entries[0].after).toBe("3 entries");
  });

  it("surfaces a tap footage change as old-removed + new-added (per-element)", () => {
    // An operator edits a tap's footage without adding/removing rows. The
    // descriptor is the tap's identity, so the move reads as the old footage
    // removed + the new footage added — not a bare "(modified)" count.
    const out = describeEventPayload(
      {
        before: {
          entry: { id: 1, branchTaps: [{ id: 1, lateralId: "L1", branchId: "B1", location: 10 }] },
        },
        after: {
          entry: { id: 1, branchTaps: [{ id: 1, lateralId: "L1", branchId: "B1", location: 15 }] },
        },
      },
      EventAction.submission_entry_updated,
    );
    expect(out.kind).toBe("diff");
    if (out.kind !== "diff") throw new Error("type narrow");
    expect(out.entries.map((e) => e.field)).toEqual(["entry.branchTaps"]);
    expect(out.entries[0].before).toBe("L1/B1 @ 10ft");
    expect(out.entries[0].after).toBe("L1/B1 @ 15ft");
  });

  it("treats null ↔ [] as a no-op — doesn't surface '0 entries → 0 entries (modified)'", () => {
    const out = describeEventPayload(
      {
        before: { entry: { id: 1, branchTaps: null } },
        after: { entry: { id: 1, branchTaps: [] } },
      },
      EventAction.submission_entry_updated,
    );
    expect(out.kind).toBe("diff");
    if (out.kind !== "diff") throw new Error("type narrow");
    expect(out.entries).toEqual([]);
  });

  it("doesn't append '(modified)' when one side is null/undefined — count change only", () => {
    const out = describeEventPayload(
      {
        before: { entry: { id: 1, branchTaps: null } },
        after: { entry: { id: 1, branchTaps: [{ id: 1 }] } },
      },
      EventAction.submission_entry_updated,
    );
    expect(out.kind).toBe("diff");
    if (out.kind !== "diff") throw new Error("type narrow");
    expect(out.entries.map((e) => e.field)).toEqual(["entry.branchTaps"]);
    expect(out.entries[0].before).toBe("0 entries");
    expect(out.entries[0].after).toBe("1 entry");
  });

  it("returns kind=snapshot with all non-null scalar fields for *_created (Tyler's 'show all data rows' ask)", () => {
    const out = describeEventPayload(
      {
        after: {
          id: 42,
          createdAt: "2026-05-21T14:09:00Z",
          updatedAt: "2026-05-21T14:09:00Z",
          submissionId: 7,
          pipeType: "lateral",
          lateralId: "L1",
          distance: 50,
          resultCode: "success",
          notes: null,
          property: { houseNumber: "123", streetName: "Main" },
        },
      },
      EventAction.submission_entry_created,
    );
    expect(out.kind).toBe("snapshot");
    if (out.kind !== "snapshot") throw new Error("type narrow");
    const fields = out.entries.map((e) => e.field);
    // id, createdAt, updatedAt, submissionId all skipped (tracking)
    // notes skipped (null)
    // pipeType, lateralId, distance, resultCode included as scalars
    // property walked into (relations without their own audit events
    // get descended; surfaces as dot-path keys)
    expect(fields).toEqual([
      "pipeType",
      "lateralId",
      "distance",
      "resultCode",
      "property.houseNumber",
      "property.streetName",
    ]);
  });

  it("returns kind=snapshot for *_deleted (same shape, from before snapshot)", () => {
    const out = describeEventPayload(
      { before: { id: 5, pipeType: "mainline", distance: 200 } },
      EventAction.submission_entry_deleted,
    );
    expect(out.kind).toBe("snapshot");
    if (out.kind !== "snapshot") throw new Error("type narrow");
    expect(out.entries.map((e) => e.field)).toEqual(["pipeType", "distance"]);
  });

  it("returns kind=state for state-machine actions (accepted)", () => {
    const out = describeEventPayload(
      { previousQcStatus: "pending", notes: "Approved on review" },
      EventAction.submission_entry_accepted,
    );
    expect(out.kind).toBe("state");
    if (out.kind !== "state") throw new Error("type narrow");
    expect(out.text).toContain("from pending");
    expect(out.text).toContain("Approved on review");
  });

  it("returns kind=state for reorder with movement count", () => {
    const out = describeEventPayload(
      { before: [{ id: 1 }, { id: 2 }, { id: 3 }], after: [{ id: 3 }, { id: 1 }, { id: 2 }] },
      EventAction.submission_entries_reordered,
    );
    expect(out.kind).toBe("state");
    if (out.kind !== "state") throw new Error("type narrow");
    expect(out.text).toBe("3 entries moved");
  });

  it("renders collaborator add/remove via the canonical snapshot path", () => {
    // Canonical shape per audit.md: `*_added` → `{ after }`,
    // `*_removed` → `{ before }`. Full SubmissionCollaborator row
    // travels in the snapshot; the existing LOOKUP_FIELDS map
    // resolves `userId` → "Operator: <name>". No special-case
    // formatter needed.
    const lookups = {
      projects: {},
      trucks: {},
      users: { 6: "Alice Jones" },
    };
    const added = describeEventPayload(
      {
        after: {
          submissionId: 12,
          userId: 6,
          addedById: 2,
          createdAt: "2026-05-27T00:00:00Z",
        },
      },
      EventAction.submission_collaborator_added,
      lookups,
    );
    expect(added.kind).toBe("snapshot");
    if (added.kind !== "snapshot") throw new Error("type narrow");
    const operatorRow = added.entries.find((e) => e.field === "userId");
    expect(operatorRow?.label).toBe("Operator");
    expect(operatorRow?.value).toBe("Alice Jones");

    const removed = describeEventPayload(
      {
        before: {
          submissionId: 12,
          userId: 6,
          addedById: 2,
          createdAt: "2026-05-27T00:00:00Z",
        },
      },
      EventAction.submission_collaborator_removed,
      lookups,
    );
    expect(removed.kind).toBe("snapshot");
    if (removed.kind !== "snapshot") throw new Error("type narrow");
    expect(removed.entries.find((e) => e.field === "userId")?.value).toBe("Alice Jones");
  });

  it("falls back to #id for collaborator events when lookup misses", () => {
    const out = describeEventPayload(
      {
        after: { submissionId: 12, userId: 99, addedById: 2, createdAt: "2026-05-27T00:00:00Z" },
      },
      EventAction.submission_collaborator_added,
      { projects: {}, trucks: {}, users: {} },
    );
    expect(out.kind).toBe("snapshot");
    if (out.kind !== "snapshot") throw new Error("type narrow");
    expect(out.entries.find((e) => e.field === "userId")?.value).toBe("#99");
  });

  it("returns kind=empty for lifecycle payloads ({})", () => {
    expect(describeEventPayload({}, EventAction.submission_locked)).toEqual({ kind: "empty" });
    expect(describeEventPayload({}, EventAction.submission_submitted)).toEqual({ kind: "empty" });
  });

  it("returns kind=empty for null/undefined payload", () => {
    expect(describeEventPayload(null, EventAction.submission_locked)).toEqual({ kind: "empty" });
    expect(describeEventPayload(undefined, EventAction.submission_locked)).toEqual({
      kind: "empty",
    });
  });

  it("resolves FK ids via lookups (truck/project/user)", () => {
    const out = describeEventPayload(
      {
        after: { id: 1, projectId: 10, truckId: 5, userId: 7, date: "2026-05-22" },
      },
      EventAction.submission_created,
      {
        projects: { 10: "Acme Pipe Co" },
        trucks: { 5: "TV-05" },
        users: { 7: "Michael Garcia" },
      },
    );
    expect(out.kind).toBe("snapshot");
    if (out.kind !== "snapshot") throw new Error("type narrow");
    const byField = Object.fromEntries(out.entries.map((e) => [e.field, e.value]));
    expect(byField.projectId).toBe("Acme Pipe Co");
    expect(byField.truckId).toBe("TV-05");
    expect(byField.userId).toBe("Michael Garcia");
    // ISO date trims to YYYY-MM-DD
    expect(byField.date).toBe("2026-05-22");
  });
});

describe("tap relation diffs — per-element, not just a count", () => {
  // Taps live nested under `entry.mainlineTaps` / `entry.branchTaps`; the
  // formatter recurses into `entry`, so the diff reaches them there.
  const updated = EventAction.submission_entry_updated;

  it("shows the added tap by descriptor, not '1 tap → 2 taps'", () => {
    const out = formatEventPayload(
      {
        before: { entry: { mainlineTaps: [{ id: 1, lateralId: "L1", location: 28.4 }] } },
        after: {
          entry: {
            mainlineTaps: [
              { id: 1, lateralId: "L1", location: 28.4 },
              { id: 2, lateralId: "L2", location: 47.2 },
            ],
          },
        },
      },
      updated,
    );
    expect(out).toContain("Mainline taps:");
    expect(out).toContain("L2 @ 47.2ft"); // the added tap is named
    expect(out).toContain("(none) → L2 @ 47.2ft"); // unchanged L1 omitted
    expect(out).not.toContain("entries"); // not a count summary
  });

  it("shows a removed tap on the before side", () => {
    const out = formatEventPayload(
      {
        before: {
          entry: {
            branchTaps: [
              { id: 1, lateralId: "L1", branchId: "B1", location: 47.2 },
              { id: 2, lateralId: "L1", branchId: "B2", location: 28.4 },
            ],
          },
        },
        after: {
          entry: { branchTaps: [{ id: 1, lateralId: "L1", branchId: "B1", location: 47.2 }] },
        },
      },
      updated,
    );
    expect(out).toContain("L1/B2 @ 28.4ft → (none)"); // removed, with branch id
  });

  it("renders a moved tap as old-removed + new-added (descriptor is identity)", () => {
    const out = formatEventPayload(
      {
        before: { entry: { mainlineTaps: [{ id: 1, lateralId: "L1", location: 28.4 }] } },
        after: { entry: { mainlineTaps: [{ id: 1, lateralId: "L1", location: 30 }] } },
      },
      updated,
    );
    expect(out).toContain("L1 @ 28.4ft → L1 @ 30ft");
  });

  it("structured diff surfaces the tap change as a DiffEntry", () => {
    const out = describeEventPayload(
      {
        before: { entry: { branchTaps: [] } },
        after: {
          entry: { branchTaps: [{ id: 9, lateralId: "L1", branchId: "B3", location: 12 }] },
        },
      },
      updated,
    );
    expect(out.kind).toBe("diff");
    if (out.kind !== "diff") throw new Error("type narrow");
    const tap = out.entries.find((e) => e.field === "entry.branchTaps");
    expect(tap?.label).toBe("Branches");
    expect(tap?.before).toBe("(none)");
    expect(tap?.after).toBe("L1/B3 @ 12ft");
  });

  it("falls back to a count summary for non-tap arrays", () => {
    const out = formatEventPayload(
      { before: { items: [{ id: 1 }] }, after: { items: [{ id: 1 }, { id: 2 }] } },
      updated,
    );
    expect(out).toContain("1 entry → 2 entries");
  });
});
