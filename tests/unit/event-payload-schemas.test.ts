/**
 * Unit tests for the audit-subsystem payload schemas.
 *
 * Sub-PR 4 ships only the lifecycle schemas (used by the submission
 * lifecycle writers it converts). Sub-PRs 5/6/7 add per-action
 * schemas for CRUD / PM-action / misc writers as those convert.
 *
 * What this file covers:
 *   - LifecyclePayload rejects any extra fields (`.strict()` —
 *     catches writer drift if someone accidentally passes data).
 *   - EventPayloadSchemas has entries for exactly the 5 lifecycle
 *     actions sub-PR 4 converts (no entries for not-yet-converted
 *     actions; sub-PR 8 enforces full coverage).
 *   - EventPayload<A> type narrows correctly for actions with
 *     schemas; future-PR actions stay `never` until their schemas
 *     land.
 *   - Shape-builder helpers (CreatedPayload / UpdatedPayload /
 *     DeletedPayload) — lightweight smoke tests of envelope
 *     composition + `.strict()` rejection of unknown keys. Full
 *     coverage with real Prisma-row snapshots arrives in sub-PRs
 *     5/6/7 alongside the CRUD writers that adopt them.
 */

import { describe, expect, it } from "vitest";
import { z } from "zod";
import { EventAction } from "@/lib/enum-metadata";
import {
  EventPayloadSchemas,
  LifecyclePayload,
  CreatedPayload,
  UpdatedPayload,
  DeletedPayload,
  type EventPayload,
} from "@/lib/audit/payload-schemas";

describe("LifecyclePayload", () => {
  it("accepts an empty object", () => {
    expect(LifecyclePayload.parse({})).toEqual({});
  });

  it("rejects any extra field (writer drift would be silent otherwise)", () => {
    expect(() => LifecyclePayload.parse({ unexpected: "x" })).toThrow();
  });

  it("rejects non-object values", () => {
    expect(() => LifecyclePayload.parse(null)).toThrow();
    expect(() => LifecyclePayload.parse("")).toThrow();
    expect(() => LifecyclePayload.parse(42)).toThrow();
  });
});

describe("EventPayloadSchemas", () => {
  it("covers every action whose writer has been converted to recordEvent", () => {
    const expectedKeys = [
      // Sub-PR 4 — submission lifecycle
      EventAction.submission_submitted,
      EventAction.submission_locked,
      EventAction.submission_unlocked,
      EventAction.submission_archived,
      EventAction.submission_unarchived,
      // Sub-PR 5 — submission_entry creates (single action across 20 entry types)
      EventAction.submission_entry_created,
      // Sub-PR 6 — submission_entry updates + deletes
      EventAction.submission_entry_updated,
      EventAction.submission_entry_deleted,
      // Sub-PR 7 — submission edits, reorder, attachments, PM state-machine
      EventAction.submission_updated,
      EventAction.submission_entries_reordered,
      EventAction.attachment_uploaded,
      EventAction.attachment_deleted,
      EventAction.submission_entry_accepted,
      EventAction.submission_entry_rejected,
      EventAction.submission_entry_video_received,
      EventAction.submission_entry_map_updated,
      // submission collaborator add/remove
      EventAction.submission_collaborator_added,
      EventAction.submission_collaborator_removed,
      // Audit-coverage expansion — submission creation + project CRUD
      EventAction.submission_created,
      EventAction.project_created,
      EventAction.project_updated,
      // Share links — mint/revoke audit
      EventAction.share_link_created,
      EventAction.share_link_revoked,
    ].sort();
    expect(Object.keys(EventPayloadSchemas).sort()).toEqual(expectedKeys);
  });

  it("submission lifecycle actions all map to LifecyclePayload", () => {
    const lifecycle: EventAction[] = [
      EventAction.submission_submitted,
      EventAction.submission_locked,
      EventAction.submission_unlocked,
      EventAction.submission_archived,
      EventAction.submission_unarchived,
    ];
    for (const action of lifecycle) {
      expect(EventPayloadSchemas[action as keyof typeof EventPayloadSchemas]).toBe(
        LifecyclePayload,
      );
    }
  });

  it("submission_entry_created accepts { after } and rejects extras (.strict envelope)", () => {
    const schema = EventPayloadSchemas[EventAction.submission_entry_created];
    expect(schema.parse({ after: { id: 1, entryType: "mainline_inspection" } })).toEqual({
      after: { id: 1, entryType: "mainline_inspection" },
    });
    expect(() => schema.parse({ after: { id: 1 }, extra: "field" })).toThrow();
    expect(() => schema.parse({ before: { id: 1 } })).toThrow();
  });
});

describe("Shape-builder helpers — type-level smoke", () => {
  // These get real-coverage in sub-PR 5+ when CRUD actions adopt
  // them; this just verifies the helpers compose with a row schema
  // and produce the right shape.

  const RowSchema = z.object({ id: z.number(), name: z.string() });

  it("CreatedPayload wraps a row schema as { after }", () => {
    const schema = CreatedPayload(RowSchema);
    expect(schema.parse({ after: { id: 1, name: "x" } })).toEqual({
      after: { id: 1, name: "x" },
    });
    expect(() => schema.parse({ before: { id: 1, name: "x" } })).toThrow();
  });

  it("UpdatedPayload wraps a row schema as { before, after }", () => {
    const schema = UpdatedPayload(RowSchema);
    expect(schema.parse({ before: { id: 1, name: "a" }, after: { id: 1, name: "b" } })).toEqual({
      before: { id: 1, name: "a" },
      after: { id: 1, name: "b" },
    });
    expect(() => schema.parse({ after: { id: 1, name: "b" } })).toThrow();
  });

  it("DeletedPayload wraps a row schema as { before }", () => {
    const schema = DeletedPayload(RowSchema);
    expect(schema.parse({ before: { id: 1, name: "x" } })).toEqual({
      before: { id: 1, name: "x" },
    });
    expect(() => schema.parse({ after: { id: 1, name: "x" } })).toThrow();
  });

  it("CreatedPayload rejects extra envelope fields (.strict() — catches writer typos)", () => {
    const schema = CreatedPayload(RowSchema);
    // A writer accidentally adding a sibling key like `notes` or
    // `snapshot` (or typo'ing `aftre`) should fail loud, not have
    // the field silently stripped by Zod's default unknownKeys
    // behavior.
    expect(() => schema.parse({ after: { id: 1, name: "x" }, notes: "extra" })).toThrow();
  });

  it("UpdatedPayload rejects extra envelope fields", () => {
    const schema = UpdatedPayload(RowSchema);
    expect(() =>
      schema.parse({
        before: { id: 1, name: "a" },
        after: { id: 1, name: "b" },
        diff: "extra",
      }),
    ).toThrow();
  });

  it("DeletedPayload rejects extra envelope fields", () => {
    const schema = DeletedPayload(RowSchema);
    expect(() => schema.parse({ before: { id: 1, name: "x" }, deletedReason: "extra" })).toThrow();
  });
});

describe("EventPayload<A> type", () => {
  it("narrows to {} for lifecycle actions with a schema entry", () => {
    // Compile-time assertion via type-only test. If this stops
    // compiling, the type util broke.
    const _x: EventPayload<typeof EventAction.submission_locked> = {};
    expect(_x).toEqual({});
  });

  it("is never for actions without a schema entry yet", () => {
    // Compile-time check — `never` should not accept any concrete
    // value. We can't easily assert "never" at runtime; the test
    // documents the intent and the type checker enforces it.
    // Pick an action whose schema lands in a later sub-PR (sub-PR
    // 7 covers state-machine / PM actions); update the action here
    // when its schema arrives.
    // user.created lands when admin user-CRUD writers are wired (no
    // converted callsite today); update when it does.
    type T = EventPayload<typeof EventAction.user_created>;
    const isNever: [T] extends [never] ? true : false = true;
    expect(isNever).toBe(true);
  });
});
