/**
 * PATCH + DELETE for the first batch of action entries migrated onto
 * `makeEntryDetailRoutes`: notes, repair-requests, address-notes.
 * Table-driven because the orchestration is shared — the per-type bit
 * typecheck can't verify is each lib's relocated `*Snapshot`, so every case
 * exercises conflict detection (matching + stale `from`), the audited update,
 * and the audited hard-delete against its own snapshot.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { EventAction } from "@/lib/enum-metadata";
import { resolveProperty } from "@/lib/submissions/entries/shared";
import { createNote } from "@/lib/submissions/entries/note";
import { createRepairRequest } from "@/lib/submissions/entries/repair-request";
import { createAddressNote } from "@/lib/submissions/entries/address-note";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission, addr } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import * as notesRoute from "@/app/api/submissions/[id]/notes/[entryId]/route";
import * as repairRoute from "@/app/api/submissions/[id]/repair-requests/[entryId]/route";
import * as addressNoteRoute from "@/app/api/submissions/[id]/address-notes/[entryId]/route";

interface DetailRoute {
  PATCH: (
    req: NextRequest,
    seg: { params: Promise<{ id: string; entryId: string }> },
  ) => Promise<Response>;
  DELETE: (
    req: NextRequest,
    seg: { params: Promise<{ id: string; entryId: string }> },
  ) => Promise<Response>;
}

interface Case {
  name: string;
  route: DetailRoute;
  /** Create the entry; returns { submissionId, entryId }. */
  make: () => Promise<{ submissionId: number; entryId: number }>;
  /** A `<bucket>.<field>` patch path, its current value, and a new value. */
  patchKey: string;
  current: unknown;
  next: unknown;
  /** Read back the patched field for the post-update assertion. */
  readField: (entryId: number) => Promise<unknown>;
}

async function baseEntry(): Promise<{ submissionId: number; projectId: number }> {
  const world = await buildBaselineWorld(prisma);
  const sub = await makeSubmission(prisma, world);
  return { submissionId: sub.id, projectId: sub.projectId };
}

const cases: Case[] = [
  {
    name: "notes",
    route: notesRoute,
    patchKey: "note.text",
    current: "first draft",
    next: "revised text",
    make: async () => {
      const { submissionId, projectId } = await baseEntry();
      const entryId = await createNote(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: { text: "first draft" },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.note.findUnique({ where: { id }, select: { text: true } }).then((r) => r?.text),
  },
  {
    name: "repair-requests",
    route: repairRoute,
    patchKey: "repairRequest.description",
    current: "leaks at the seal",
    next: "leaks badly at the seal",
    make: async () => {
      const { submissionId, projectId } = await baseEntry();
      const entryId = await createRepairRequest(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: { equipmentAffected: "Aries crawler", description: "leaks at the seal" },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.repairRequest
        .findUnique({ where: { id }, select: { description: true } })
        .then((r) => r?.description),
  },
  {
    name: "address-notes",
    route: addressNoteRoute,
    patchKey: "addressNote.text",
    current: "gate code 4821",
    next: "gate code changed to 1199",
    make: async () => {
      const { submissionId, projectId } = await baseEntry();
      const propertyId = await resolveProperty(prisma, projectId, addr("123"));
      const entryId = await createAddressNote(prisma, {
        submissionId,
        projectId,
        sortOrder: 0,
        notes: null,
        input: { propertyId, text: "gate code 4821" },
      });
      return { submissionId, entryId };
    },
    readField: (id) =>
      prisma.addressNote.findUnique({ where: { id }, select: { text: true } }).then((r) => r?.text),
  },
];

function call(
  route: DetailRoute,
  method: "PATCH" | "DELETE",
  submissionId: number,
  entryId: number,
  body: unknown,
  cookie: string,
): Promise<Response> {
  const headers: Record<string, string> = {
    "x-request-id": "req_test0000000000000000000000",
    "content-type": "application/json",
    cookie,
  };
  const req = new NextRequest(`http://localhost/api/submissions/${submissionId}/x/${entryId}`, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const seg = { params: Promise.resolve({ id: String(submissionId), entryId: String(entryId) }) };
  return method === "DELETE" ? route.DELETE(req, seg) : route.PATCH(req, seg);
}

describe.each(cases)("$name detail (makeEntryDetailRoutes)", (c) => {
  it("applies a field patch (matching from) and audits an update", async () => {
    const { submissionId, entryId } = await c.make();
    const { cookie } = await loginAs("manager");
    const res = await call(
      c.route,
      "PATCH",
      submissionId,
      entryId,
      { patches: { [c.patchKey]: { from: c.current, to: c.next } } },
      cookie,
    );
    expect(res.status).toBe(200);
    expect(await c.readField(entryId)).toEqual(c.next);
    const ev = await prisma.event.findFirst({
      where: { action: EventAction.submission_entry_updated, targetId: entryId },
    });
    expect(ev).not.toBeNull();
  });

  it("409s on a stale baseline (the relocated snapshot drives conflict detection)", async () => {
    const { submissionId, entryId } = await c.make();
    const { cookie } = await loginAs("manager");
    const res = await call(
      c.route,
      "PATCH",
      submissionId,
      entryId,
      { patches: { [c.patchKey]: { from: "STALE — never the real value", to: c.next } } },
      cookie,
    );
    expect(res.status).toBe(409);
  });

  it("hard-deletes the row and audits", async () => {
    const { submissionId, entryId } = await c.make();
    const { cookie } = await loginAs("manager");
    const res = await call(c.route, "DELETE", submissionId, entryId, undefined, cookie);
    expect(res.status).toBe(204);
    expect(await prisma.submissionEntry.findUnique({ where: { id: entryId } })).toBeNull();
    const ev = await prisma.event.findFirst({
      where: { action: EventAction.submission_entry_deleted, targetId: entryId },
    });
    expect(ev).not.toBeNull();
  });
});
