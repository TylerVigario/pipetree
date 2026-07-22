/**
 * Audit-coverage expansion + operator project-edit relax.
 *
 * Before this, `project_created` / `project_updated` were enum-defined but
 * never emitted (projects had zero audit), and `submission_created` was the
 * one gap on the otherwise-covered submission spine. This pins that the three
 * now record `Event` rows with the right actor + before/after snapshot, and
 * that the project PATCH is relaxed so an operator can edit the location until
 * a PM+ locks it — the audit being the "verify" that licenses that trust.
 *
 * `next/cache` is stubbed because the write routes call `revalidateTag`, which
 * needs Next's request store (absent in the in-process rig — the same reason
 * `projects-contract` / `clients-trucks-contract` only exercise reads).
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({ revalidateTag: vi.fn() }));

import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { EventAction, EventActorSource, EventTargetType } from "@/lib/enum-metadata";
import { buildBaselineWorld } from "../../helpers/world";
import { loginAs } from "../../helpers/auth";
import { POST as createProject } from "@/app/api/projects/route";
import { PATCH as patchProject } from "@/app/api/projects/[id]/route";
import { POST as createSubmission } from "@/app/api/submissions/route";

const REQ = "req_test0000000000000000000000";

function post(url: string, cookie: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: "POST",
    headers: { "x-request-id": REQ, "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
}

function patch(url: string, cookie: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: "PATCH",
    headers: { "x-request-id": REQ, "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  });
}

const noSeg = { params: Promise.resolve({}) };
const seg = (id: number) => ({ params: Promise.resolve({ id: String(id) }) });

let counter = 0;

/** A fresh, isolated project (unique name) owned by the baseline world's
 *  client, so tests don't fight over the shared world project or leak lock
 *  state into each other. */
async function freshProject(overrides: Record<string, unknown> = {}) {
  const world = await buildBaselineWorld(prisma);
  const base = await prisma.project.findUniqueOrThrow({ where: { id: world.projectId } });
  counter += 1;
  return prisma.project.create({
    data: {
      name: `Audit Test Project ${counter}`,
      clientId: base.clientId,
      city: "Fresno",
      state: "CA",
      latitude: 36.7378,
      longitude: -119.7871,
      locationLocked: false,
      ...overrides,
    },
  });
}

describe("audit coverage — project + submission creation/update", () => {
  it("POST /api/projects records project_created (actor + after snapshot)", async () => {
    const world = await buildBaselineWorld(prisma);
    const base = await prisma.project.findUniqueOrThrow({ where: { id: world.projectId } });
    const { cookie, userId } = await loginAs("admin");
    counter += 1;
    const name = `Audit Create Project ${counter}`;

    const res = await createProject(
      post("/api/projects", cookie, {
        name,
        clientId: base.clientId,
        city: "Fresno",
        state: "CA",
        latitude: 36.7378,
        longitude: -119.7871,
      }),
      noSeg,
    );
    expect(res.status).toBe(201);
    const created = (await res.json()) as { id: number };

    const event = await prisma.event.findFirst({
      where: { action: EventAction.project_created, targetId: created.id },
    });
    expect(event).not.toBeNull();
    expect(event?.targetType).toBe(EventTargetType.project);
    expect(event?.actorSource).toBe(EventActorSource.session);
    expect(event?.actorUserId).toBe(userId);
    const payload = event?.payload as { after?: { id?: number; name?: string } };
    expect(payload.after?.id).toBe(created.id);
    expect(payload.after?.name).toBe(name);
  });

  it("PATCH /api/projects/[id] records project_updated with before + after", async () => {
    const project = await freshProject({ city: "Fresno" });
    const { cookie, userId } = await loginAs("manager");

    const res = await patchProject(
      patch(`/api/projects/${project.id}`, cookie, { city: "Clovis" }),
      seg(project.id),
    );
    expect(res.status).toBe(200);

    const event = await prisma.event.findFirst({
      where: { action: EventAction.project_updated, targetId: project.id },
      orderBy: { id: "desc" },
    });
    expect(event).not.toBeNull();
    expect(event?.actorUserId).toBe(userId);
    const payload = event?.payload as { before?: { city?: string }; after?: { city?: string } };
    expect(payload.before?.city).toBe("Fresno");
    expect(payload.after?.city).toBe("Clovis");
  });

  it("operator CAN edit project location while unlocked (200 + audited as operator)", async () => {
    const project = await freshProject({ locationLocked: false });
    const { cookie, userId } = await loginAs("operator");

    const res = await patchProject(
      patch(`/api/projects/${project.id}`, cookie, { latitude: 37.0, longitude: -120.0 }),
      seg(project.id),
    );
    expect(res.status).toBe(200);

    const event = await prisma.event.findFirst({
      where: {
        action: EventAction.project_updated,
        targetId: project.id,
        actorUserId: userId,
      },
      orderBy: { id: "desc" },
    });
    expect(event).not.toBeNull();
  });

  it("operator CANNOT edit location once PM+ has locked it (403)", async () => {
    const project = await freshProject({ locationLocked: true });
    const { cookie } = await loginAs("operator");

    const res = await patchProject(
      patch(`/api/projects/${project.id}`, cookie, { latitude: 38.0 }),
      seg(project.id),
    );
    expect(res.status).toBe(403);
  });

  it("operator CANNOT change name / lock / active — PM+ only (403)", async () => {
    const project = await freshProject({ locationLocked: false });
    const { cookie } = await loginAs("operator");

    const rename = await patchProject(
      patch(`/api/projects/${project.id}`, cookie, { name: `Renamed ${counter}` }),
      seg(project.id),
    );
    expect(rename.status).toBe(403);

    const lock = await patchProject(
      patch(`/api/projects/${project.id}`, cookie, { locationLocked: true }),
      seg(project.id),
    );
    expect(lock.status).toBe(403);
  });

  it("empty PATCH payload is a no-op: 200 echo, no audit event, no write", async () => {
    const project = await freshProject();
    const { cookie } = await loginAs("manager");

    const res = await patchProject(
      patch(`/api/projects/${project.id}`, cookie, {}),
      seg(project.id),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { id: number };
    expect(body.id).toBe(project.id);

    const event = await prisma.event.findFirst({
      where: { action: EventAction.project_updated, targetId: project.id },
    });
    expect(event).toBeNull();

    const row = await prisma.project.findUniqueOrThrow({ where: { id: project.id } });
    expect(row.updatedAt.getTime()).toBe(project.updatedAt.getTime());
  });

  it("PM+ can still edit everything (name), and it's audited", async () => {
    const project = await freshProject();
    const { cookie } = await loginAs("manager");
    counter += 1;

    const res = await patchProject(
      patch(`/api/projects/${project.id}`, cookie, { name: `PM Renamed ${counter}` }),
      seg(project.id),
    );
    expect(res.status).toBe(200);
    const event = await prisma.event.findFirst({
      where: { action: EventAction.project_updated, targetId: project.id },
      orderBy: { id: "desc" },
    });
    expect(event).not.toBeNull();
  });

  it("POST /api/submissions records submission_created (relation-free snapshot) and the 201 body carries collaborators", async () => {
    const world = await buildBaselineWorld(prisma);
    const { cookie, userId } = await loginAs("manager");

    const res = await createSubmission(
      post("/api/submissions", cookie, {
        workDate: "2026-07-02",
        projectId: world.projectId,
        truckId: world.truckId,
        // The world's own user is an active operator — exercises the
        // "header re-read after collaborator writes" path.
        collaboratorUserIds: [world.userId],
      }),
      noSeg,
    );
    expect(res.status).toBe(201);
    const created = (await res.json()) as { id: number; collaborators: { userId: number }[] };
    // Response reflects the collaborators created in the same tx —
    // a header read taken from the bare create would show [].
    expect(created.collaborators.map((c) => c.userId)).toEqual([world.userId]);

    const event = await prisma.event.findFirst({
      where: { action: EventAction.submission_created, targetId: created.id },
    });
    expect(event).not.toBeNull();
    expect(event?.targetType).toBe(EventTargetType.submission);
    expect(event?.actorUserId).toBe(userId);
    // Snapshot is the relation-free row (same shape discipline as
    // submission_updated) — joined header relations must not leak
    // into the JSONB payload.
    const after = (event?.payload as { after: Record<string, unknown> }).after;
    expect(after.id).toBe(created.id);
    for (const rel of ["user", "project", "truck", "collaborators"]) {
      expect(after).not.toHaveProperty(rel);
    }
  });
});
