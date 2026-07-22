/**
 * pipeSystem carryforward — lateral/branch kinds sit OUTSIDE the carry
 * in both directions (docs/entry/carryforward.md).
 *
 * The original bug: a prior mainline's `storm` carried into a lateral
 * inspection, overwriting the pinned sewer default through a form
 * field that renders no picker — six storm laterals reached prod. The
 * mirror bug the pin alone would create: pinned-sewer laterals
 * SOURCING the carry would flip a storm mainline session back to
 * sewer after any lateral detour. Both directions are pinned here;
 * the wire-level schema gate is pinned in
 * tests/integration/api/lateral-sewer-pin.test.ts.
 */

import { describe, expect, it } from "vitest";
import { PipeSystem } from "@/lib/enum-metadata";
import { applyCarryforward } from "@/app/(dashboard)/submissions/[id]/submission-helpers";
import { getLateralInspectionDefaults } from "@/app/(dashboard)/submissions/[id]/entries/lateral-inspection";
import { getBranchInspectionDefaults } from "@/app/(dashboard)/submissions/[id]/entries/branch-inspection";
import { getMainlineInspectionDefaults } from "@/app/(dashboard)/submissions/[id]/entries/mainline-inspection";
import { getTrafficControlRequestDefaults } from "@/app/(dashboard)/submissions/[id]/entries/traffic-control-request";
import type { LoadedEntry } from "@/lib/submissions/entries/load";

/** Minimal walk fixtures — applyCarryforward only reads the fields
 *  each kind's case touches (same casting idiom as the reducer test). */
const stormMainline = () =>
  ({
    kind: "mainlineInspection",
    pipeSystem: PipeSystem.storm,
    visualOnly: false,
    entry: { id: 1 },
  }) as unknown as LoadedEntry;

const sewerLateral = () =>
  ({
    kind: "lateralInspection",
    pipeSystem: PipeSystem.sewer,
    visualOnly: false,
    direction: "upstream",
    lateralId: "L1",
    property: null,
    entry: { id: 2 },
  }) as unknown as LoadedEntry;

describe("pipeSystem carryforward — lateral/branch exclusion", () => {
  it("a prior storm mainline does NOT carry into a lateral inspection (stays pinned sewer)", () => {
    const next = applyCarryforward(getLateralInspectionDefaults(), [stormMainline()]);
    expect(next.kind).toBe("lateralInspection");
    if (next.kind === "lateralInspection") expect(next.pipeSystem).toBe(PipeSystem.sewer);
  });

  it("a prior storm mainline does NOT carry into a branch inspection", () => {
    const next = applyCarryforward(getBranchInspectionDefaults(), [stormMainline()]);
    if (next.kind === "branchInspection") expect(next.pipeSystem).toBe(PipeSystem.sewer);
  });

  it("traffic control carries nothing in (early return — provides only)", () => {
    const defaults = getTrafficControlRequestDefaults();
    const next = applyCarryforward(defaults, [stormMainline()]);
    expect(next).toEqual(defaults);
  });

  it("a lateral detour does not flip a storm mainline session back to sewer (laterals don't provide)", () => {
    // Session order: storm mainline, then a (pinned-sewer) lateral,
    // then a NEW mainline — the operator's storm preference must
    // survive the detour.
    const next = applyCarryforward(getMainlineInspectionDefaults(), [
      stormMainline(),
      sewerLateral(),
    ]);
    if (next.kind === "mainlineInspection") expect(next.pipeSystem).toBe(PipeSystem.storm);
  });
});
