/**
 * Laterals are sewer-only — schema pin + carryforward exclusion.
 *
 * A carryforward bug let a prior mainline's `storm` overwrite the
 * lateral form's pinned sewer default through a field that renders no
 * picker (6 storm laterals reached prod). The contract now: the four
 * lateral/branch kinds with a pipeSystem column (both inspections,
 * both jetting requests) pin `pipeSystem = sewer` at the schema, and
 * sit outside the pipeSystem carry in both directions. The carry
 * halves are pinned in tests/unit/carryforward-pipe-system.test.ts;
 * this file pins the wire-level schema gate.
 */

import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import prisma from "@/lib/db";
import { AccessPointType, Direction, PipeSystem, ResultCode } from "@/lib/enum-metadata";
import { resolveProperty } from "@/lib/submissions/entries/shared";
import { buildBaselineWorld } from "../../helpers/world";
import { makeSubmission, makeLateralRun, addr } from "../../helpers/factories";
import { loginAs } from "../../helpers/auth";
import { POST } from "@/app/api/submissions/[id]/lateral-inspections/route";
import { PATCH } from "@/app/api/submissions/[id]/lateral-inspections/[entryId]/route";

function post(submissionId: number, body: unknown, cookie: string): Promise<Response> {
  const req = new NextRequest(
    `http://localhost/api/submissions/${submissionId}/lateral-inspections`,
    {
      method: "POST",
      headers: {
        "x-request-id": "req_test0000000000000000000000",
        "content-type": "application/json",
        cookie,
      },
      body: JSON.stringify(body),
    },
  );
  return POST(req, { params: Promise.resolve({ id: String(submissionId) }) });
}

async function validPayload(projectId: number, pipeSystem: PipeSystem) {
  const propertyId = await resolveProperty(prisma, projectId, addr("120"));
  return {
    notes: null,
    lateralInspection: {
      propertyId,
      building: null,
      lateralId: "L1",
      pipeSystem,
      fromType: AccessPointType.M,
      fromId: "M1",
      toType: AccessPointType.CO,
      toId: "CO1",
      direction: Direction.upstream,
      isContinuation: false,
      distance: 42,
      resultCode: ResultCode.success,
      depthFrom: null,
      depthTo: null,
      visualOnly: false,
      permissionRequired: false,
      branches: [],
    },
  };
}

describe("lateral inspections are sewer-only at the wire", () => {
  it("sewer creates (201); the identical payload with storm is rejected (400)", async () => {
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const { cookie } = await loginAs("manager");

    const sewer = await post(sub.id, await validPayload(world.projectId, PipeSystem.sewer), cookie);
    expect(sewer.status).toBe(201);

    const storm = await post(sub.id, await validPayload(world.projectId, PipeSystem.storm), cookie);
    expect(storm.status).toBe(400);
  });

  it("the PATCH surface cannot write storm either (patch guard, 400)", async () => {
    // The patch primitive's `to` is unknown-typed — without the
    // refineSewerOnlyPipeSystem guard, a crafted patch would slip
    // around the create schema's literal pin.
    const world = await buildBaselineWorld(prisma);
    const sub = await makeSubmission(prisma, world);
    const run = await makeLateralRun(prisma, sub, {
      address: addr("124"),
      building: null,
      distance: 30,
      from: { type: AccessPointType.M, id: "" },
      to: { type: AccessPointType.F, id: "" },
    });
    const { cookie } = await loginAs("manager");

    const req = new NextRequest(
      `http://localhost/api/submissions/${sub.id}/lateral-inspections/${run.id}`,
      {
        method: "PATCH",
        headers: {
          "x-request-id": "req_test0000000000000000000000",
          "content-type": "application/json",
          cookie,
        },
        body: JSON.stringify({
          patches: {
            "lateralInspection.pipeSystem": { from: PipeSystem.sewer, to: PipeSystem.storm },
          },
        }),
      },
    );
    const res = await PATCH(req, {
      params: Promise.resolve({ id: String(sub.id), entryId: String(run.id) }),
    });
    expect(res.status).toBe(400);

    const row = await prisma.lateralInspection.findUniqueOrThrow({ where: { id: run.id } });
    expect(row.pipeSystem).toBe(PipeSystem.sewer);
  });
});
