/**
 * Sewer-only pins across ALL four lateral/branch kinds — schema-level
 * regression guard so a loosened literal or dropped patch refinement
 * fails here immediately. Wire-level behavior (route → 400, row
 * unchanged) is pinned once, for lateral inspections, in
 * tests/integration/api/lateral-sewer-pin.test.ts; these specs pin
 * the same contract on every kind without four route fixtures.
 */

import { describe, expect, it } from "vitest";
import { AccessPointType, Direction, PipeSystem, ResultCode } from "@/lib/enum-metadata";
import {
  lateralInspectionCreateSchema,
  lateralInspectionPatchSchema,
} from "@/lib/submissions/entries/lateral-inspection";
import {
  branchInspectionCreateSchema,
  branchInspectionPatchSchema,
} from "@/lib/submissions/entries/branch-inspection";
import {
  lateralJettingRequestCreateSchema,
  lateralJettingRequestPatchSchema,
} from "@/lib/submissions/entries/lateral-jetting-request";
import {
  branchJettingRequestCreateSchema,
  branchJettingRequestPatchSchema,
} from "@/lib/submissions/entries/branch-jetting-request";

const inspectionChild = {
  propertyId: 1,
  building: null,
  lateralId: "L1",
  pipeSystem: PipeSystem.sewer,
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
};

const jrChild = {
  propertyId: 1,
  lateralId: "L1",
  pipeSystem: PipeSystem.sewer,
  fromType: AccessPointType.M,
  fromId: "M1",
  toType: AccessPointType.CO,
  toId: "CO1",
  reason: "roots",
};

const CASES = [
  {
    name: "lateralInspection",
    schema: lateralInspectionCreateSchema,
    key: "lateralInspection",
    child: inspectionChild,
  },
  {
    name: "branchInspection",
    schema: branchInspectionCreateSchema,
    key: "branchInspection",
    child: { ...inspectionChild, branchId: "B1" },
  },
  {
    name: "lateralJettingRequest",
    schema: lateralJettingRequestCreateSchema,
    key: "lateralJettingRequest",
    child: jrChild,
  },
  {
    name: "branchJettingRequest",
    schema: branchJettingRequestCreateSchema,
    key: "branchJettingRequest",
    child: { ...jrChild, branchId: "B1" },
  },
] as const;

const PATCH_CASES = [
  { name: "lateralInspection", schema: lateralInspectionPatchSchema, key: "lateralInspection" },
  { name: "branchInspection", schema: branchInspectionPatchSchema, key: "branchInspection" },
  {
    name: "lateralJettingRequest",
    schema: lateralJettingRequestPatchSchema,
    key: "lateralJettingRequest",
  },
  {
    name: "branchJettingRequest",
    schema: branchJettingRequestPatchSchema,
    key: "branchJettingRequest",
  },
] as const;

describe("create schemas pin pipeSystem = sewer", () => {
  for (const c of CASES) {
    it(`${c.name}: sewer parses, storm is rejected`, () => {
      const sewer = c.schema.safeParse({ notes: null, [c.key]: c.child });
      expect(sewer.success).toBe(true);

      const storm = c.schema.safeParse({
        notes: null,
        [c.key]: { ...c.child, pipeSystem: PipeSystem.storm },
      });
      expect(storm.success).toBe(false);
    });
  }
});

describe("patch schemas reject a storm pipeSystem write", () => {
  for (const c of PATCH_CASES) {
    it(`${c.name}: patch to storm fails, patch to sewer passes`, () => {
      const storm = c.schema.safeParse({
        patches: {
          [`${c.key}.pipeSystem`]: { from: PipeSystem.sewer, to: PipeSystem.storm },
        },
      });
      expect(storm.success).toBe(false);
      // The issue points at the real input location (patches.<key>),
      // not the record key at the root.
      if (!storm.success) {
        expect(storm.error.issues[0].path[0]).toBe("patches");
      }

      const sewer = c.schema.safeParse({
        patches: {
          [`${c.key}.pipeSystem`]: { from: PipeSystem.sewer, to: PipeSystem.sewer },
        },
      });
      expect(sewer.success).toBe(true);
    });
  }
});
