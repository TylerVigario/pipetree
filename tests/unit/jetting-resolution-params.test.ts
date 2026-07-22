/**
 * Jetting resolution revamp — optional PSI / GPM / nozzle-head params,
 * and the reframed action-result labels.
 *
 * The params are optional (nullable) — the operator records what they
 * know. These pin the create-schema acceptance (populated + null) and
 * the non-negative / known-enum guards, plus the relabeled
 * ActionResultLabel (the result now describes the work attempt, not the
 * pipe's efficacy: Clean / Maybe / Needs more).
 */

import { describe, expect, it } from "vitest";
import { ActionResultLabel, NozzleHead, ResultCode } from "@/lib/enum-metadata";
import { mainlineJettingCreateSchema } from "@/lib/submissions/entries/mainline-jetting";

const baseMainline = {
  pipeSystem: "sewer",
  fromType: "MH",
  fromId: "MH1",
  toType: "MH",
  toId: "MH2",
  passes: 2,
  plugUsed: false,
  resultCode: ResultCode.success,
};

describe("jetting resolution params (create schema)", () => {
  it("accepts populated PSI / GPM / nozzle head", () => {
    const r = mainlineJettingCreateSchema.safeParse({
      notes: null,
      mainlineJetting: {
        ...baseMainline,
        pressurePsi: 4000,
        flowGpm: 60,
        nozzleHead: NozzleHead.rotary,
      },
    });
    expect(r.success).toBe(true);
  });

  it("accepts null params (not recorded)", () => {
    const r = mainlineJettingCreateSchema.safeParse({
      notes: null,
      mainlineJetting: { ...baseMainline, pressurePsi: null, flowGpm: null, nozzleHead: null },
    });
    expect(r.success).toBe(true);
  });

  it("rejects a negative PSI", () => {
    const r = mainlineJettingCreateSchema.safeParse({
      notes: null,
      mainlineJetting: { ...baseMainline, pressurePsi: -1, flowGpm: null, nozzleHead: null },
    });
    expect(r.success).toBe(false);
  });

  it("rejects an unknown nozzle head", () => {
    const r = mainlineJettingCreateSchema.safeParse({
      notes: null,
      mainlineJetting: {
        ...baseMainline,
        pressurePsi: null,
        flowGpm: null,
        nozzleHead: "warthog",
      },
    });
    expect(r.success).toBe(false);
  });
});

describe("non-Clean result requires notes (server-side)", () => {
  it("rejects a Needs-more (unsuccessful) result with null notes", () => {
    const r = mainlineJettingCreateSchema.safeParse({
      notes: null,
      mainlineJetting: {
        ...baseMainline,
        resultCode: ResultCode.unsuccessful,
        pressurePsi: null,
        flowGpm: null,
        nozzleHead: null,
      },
    });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.some((i) => i.path.includes("notes"))).toBe(true);
  });

  it("rejects a Maybe (questionable) result with blank notes", () => {
    const r = mainlineJettingCreateSchema.safeParse({
      notes: "   ",
      mainlineJetting: {
        ...baseMainline,
        resultCode: ResultCode.questionable,
        pressurePsi: null,
        flowGpm: null,
        nozzleHead: null,
      },
    });
    expect(r.success).toBe(false);
  });

  it("accepts a Needs-more result when the reason is recorded", () => {
    const r = mainlineJettingCreateSchema.safeParse({
      notes: "couldn't reach the blockage past 80ft",
      mainlineJetting: {
        ...baseMainline,
        resultCode: ResultCode.unsuccessful,
        pressurePsi: null,
        flowGpm: null,
        nozzleHead: null,
      },
    });
    expect(r.success).toBe(true);
  });

  it("accepts a Clean result with no notes", () => {
    const r = mainlineJettingCreateSchema.safeParse({
      notes: null,
      mainlineJetting: { ...baseMainline, pressurePsi: null, flowGpm: null, nozzleHead: null },
    });
    expect(r.success).toBe(true);
  });
});

describe("reframed action-result labels", () => {
  it("describes the work attempt, not pipe efficacy", () => {
    expect(ActionResultLabel[ResultCode.success]).toBe("Clean");
    expect(ActionResultLabel[ResultCode.questionable]).toBe("Maybe");
    expect(ActionResultLabel[ResultCode.unsuccessful]).toBe("Needs more");
  });
});
