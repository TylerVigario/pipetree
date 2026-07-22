/**
 * Integration tests for `recordEvent()` — the canonical writer for
 * the audit `Event` table. Exercises the full insert + the
 * append-only trigger sub-PR 1 added.
 *
 * Each test runs inside a per-test transaction (helpers/db.ts) so
 * the shared `pipetree_test` schema stays clean. The trigger tests
 * use Prisma's typed `updateMany` / `deleteMany` APIs — the same
 * surface application code would use — so a green result means the
 * trigger refuses mutations through the normal write path, not just
 * raw SQL.
 *
 * The trigger DDL lives in the migration that created Event; the
 * test-DB setup (`tests/helpers/setup.ts`) re-applies it after
 * `prisma db push` since `db push` doesn't run migration SQL.
 */

import { expect } from "vitest";
import { test } from "../../helpers/db";
import { EventAction, EventActorSource, EventTargetType } from "@/lib/enum-metadata";
import { recordEvent, systemContext } from "@/lib/audit/record-event";

test("recordEvent inserts a row with the TypeID prefix + all columns populated", async (tx) => {
  await recordEvent({
    client: tx,
    action: EventAction.submission_locked,
    target: { type: EventTargetType.submission, id: 999_999 },
    payload: {},
    ...systemContext(),
  });

  const rows = await tx.event.findMany({
    where: { targetType: EventTargetType.submission, targetId: 999_999 },
  });
  expect(rows).toHaveLength(1);
  const row = rows[0];

  expect(row.id).toMatch(/^evt_[0-9a-z]{26}$/);
  expect(row.action).toBe(EventAction.submission_locked);
  expect(row.targetType).toBe(EventTargetType.submission);
  expect(row.targetId).toBe(999_999);
  expect(row.actorSource).toBe(EventActorSource.system);
  expect(row.actorUserId).toBeNull();
  expect(row.actorTokenId).toBeNull();
  expect(row.requestId).toBeNull();
  expect(row.ip).toBeNull();
  expect(row.userAgent).toBeNull();
  expect(row.payload).toEqual({});
  expect(row.payloadVersion).toBe(1);
  expect(row.recordedAt).toBeInstanceOf(Date);
});

test("recordEvent serialises a non-empty payload as JSONB", async (tx) => {
  const snapshot = {
    before: { id: 1, locked: false, status: "submitted" },
    after: { id: 1, locked: true, status: "submitted" },
  };

  await recordEvent({
    client: tx,
    action: EventAction.submission_updated,
    target: { type: EventTargetType.submission, id: 1 },
    payload: snapshot,
    ...systemContext(),
  });

  const row = await tx.event.findFirstOrThrow({
    where: { action: EventAction.submission_updated, targetId: 1 },
  });
  expect(row.payload).toEqual(snapshot);
});

test("recordEvent honours a non-default payloadVersion", async (tx) => {
  await recordEvent({
    client: tx,
    action: EventAction.submission_entry_accepted,
    target: { type: EventTargetType.submission_entry, id: 42 },
    payload: { previousQcStatus: null, notes: "PM-approved" },
    payloadVersion: 2,
    ...systemContext(),
  });

  const row = await tx.event.findFirstOrThrow({
    where: { action: EventAction.submission_entry_accepted, targetId: 42 },
  });
  expect(row.payloadVersion).toBe(2);
});

test("recordEvent coerces Date instances in the payload to ISO strings", async (tx) => {
  // Writers in sub-PRs 5/6/7 pass Prisma result objects directly,
  // and those objects carry `Date` instances on createdAt/updatedAt
  // and similar timestamp columns. The recordEvent JSON round-trip
  // coerces them to ISO strings — the canonical JSONB
  // representation — so readers see strings, not deserialised
  // Date objects, and Prisma's Json column accepts the value
  // regardless of toJSON-method portability across Prisma versions.
  const createdAt = new Date("2026-05-24T12:34:56.789Z");
  const updatedAt = new Date("2026-05-24T13:00:00.000Z");

  await recordEvent({
    client: tx,
    action: EventAction.submission_entry_created,
    target: { type: EventTargetType.submission_entry, id: 555_555 },
    payload: {
      after: {
        id: 555_555,
        entryType: "mainline_inspection",
        notes: "test",
        createdAt,
        updatedAt,
        nested: { capturedAt: createdAt },
      },
    },
    ...systemContext(),
  });

  const row = await tx.event.findFirstOrThrow({
    where: { targetType: EventTargetType.submission_entry, targetId: 555_555 },
  });

  // The stored payload should have ISO strings, not Date instances
  // (those wouldn't even survive Postgres's JSONB round-trip).
  expect(row.payload).toEqual({
    after: {
      id: 555_555,
      entryType: "mainline_inspection",
      notes: "test",
      createdAt: "2026-05-24T12:34:56.789Z",
      updatedAt: "2026-05-24T13:00:00.000Z",
      nested: { capturedAt: "2026-05-24T12:34:56.789Z" },
    },
  });
});

test("recordEvent generates a unique id per call", async (tx) => {
  // Uses submission_updated rather than settings_updated because
  // sub-PR 8's signature tightening constrains the `action` arg to
  // actions with a payload-schema entry; settings_updated has no
  // writer + no schema today.
  const ids: string[] = [];
  for (let i = 0; i < 10; i++) {
    await recordEvent({
      client: tx,
      action: EventAction.submission_updated,
      target: { type: EventTargetType.submission, id: 9_000_000 + i },
      payload: { before: { iteration: i - 1 }, after: { iteration: i } },
      ...systemContext(),
    });
  }
  const rows = await tx.event.findMany({
    where: { action: EventAction.submission_updated, targetId: { gte: 9_000_000, lt: 9_000_010 } },
    orderBy: { recordedAt: "asc" },
  });
  for (const row of rows) ids.push(row.id);
  expect(new Set(ids).size).toBe(rows.length);
});

test("recordEvent throws when payload fails the per-action schema", async (tx) => {
  // Sub-PR 8 added runtime validation via EventPayloadSchemas[action]
  // .parse(payload). This test pins that contract — both an envelope
  // typo (unknown key on a .strict() schema) and a wrong value type
  // for a known key must reject before the insert lands. Belt-and-
  // suspenders for the type-level guarantee.

  // Envelope typo: `aftre` instead of `after` on submission_entry_created
  // (CreatedPayload is .strict() so unknown keys throw).
  await expect(
    recordEvent({
      client: tx,
      action: EventAction.submission_entry_created,
      target: { type: EventTargetType.submission_entry, id: 111_111 },
      // @ts-expect-error — deliberately wrong shape; runtime parse must catch it
      payload: { aftre: { id: 111_111 } },
      ...systemContext(),
    }),
  ).rejects.toThrow();

  // Wrong value type: previousQcStatus on submission_entry_accepted is
  // z.nativeEnum(QcStatus).nullable(); a plain string that isn't a
  // QcStatus value must reject.
  await expect(
    recordEvent({
      client: tx,
      action: EventAction.submission_entry_accepted,
      target: { type: EventTargetType.submission_entry, id: 222_222 },
      // @ts-expect-error — deliberately wrong value; runtime parse must catch it
      payload: { previousQcStatus: "not-a-qc-status" },
      ...systemContext(),
    }),
  ).rejects.toThrow();

  // Neither attempt should have landed a row.
  const rows = await tx.event.findMany({
    where: { targetId: { in: [111_111, 222_222] } },
  });
  expect(rows).toHaveLength(0);
});

test("append-only trigger blocks UPDATE on Event rows", async (tx) => {
  await recordEvent({
    client: tx,
    action: EventAction.submission_archived,
    target: { type: EventTargetType.submission, id: 12345 },
    payload: {},
    ...systemContext(),
  });

  // Raw UPDATE through Prisma's typed API — should be refused by the
  // trigger sub-PR 1 installed.
  await expect(
    tx.event.updateMany({
      where: { targetType: EventTargetType.submission, targetId: 12345 },
      data: { payloadVersion: 99 },
    }),
  ).rejects.toThrow(/append-only/);
});

test("append-only trigger blocks DELETE on Event rows", async (tx) => {
  await recordEvent({
    client: tx,
    action: EventAction.submission_unarchived,
    target: { type: EventTargetType.submission, id: 67890 },
    payload: {},
    ...systemContext(),
  });

  await expect(
    tx.event.deleteMany({
      where: { targetType: EventTargetType.submission, targetId: 67890 },
    }),
  ).rejects.toThrow(/append-only/);
});
