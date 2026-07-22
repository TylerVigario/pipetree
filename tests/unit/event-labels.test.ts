/**
 * Unit tests for the EventAction / EventTargetType / EventActorSource
 * Label maps in `src/lib/enum-metadata.ts`.
 *
 * These are mechanical maps (one display string per enum value); the
 * tests assert:
 *
 *   1. Coverage — every enum value has an entry (the `satisfies`
 *      constraint on the map definition already enforces this at
 *      compile time, but exercising it at runtime guards against a
 *      future generator edit drifting the satisfies away).
 *
 *   2. Action label format — every EventActionLabel value is the
 *      `noun.verb_or_state` dotted form, and the noun matches the
 *      enum value's underscore-split prefix. This is the load-bearing
 *      convention from docs/platform/audit.md ("storage stays
 *      canonical, display is convention") — keeping it tested
 *      catches typos.
 */

import { describe, expect, it } from "vitest";
import {
  EventAction,
  EventActionLabel,
  EventActorSource,
  EventActorSourceLabel,
  EventTargetType,
  EventTargetTypeLabel,
} from "@/lib/enum-metadata";

describe("EventActionLabel", () => {
  it("covers every EventAction enum value", () => {
    for (const action of Object.values(EventAction)) {
      expect(EventActionLabel).toHaveProperty(action);
      expect(EventActionLabel[action]).toBeTypeOf("string");
      expect(EventActionLabel[action].length).toBeGreaterThan(0);
    }
  });

  it("formats every label as `noun.verb_or_state` matching the enum value", () => {
    for (const action of Object.values(EventAction)) {
      const label = EventActionLabel[action];
      // Exactly one dot.
      expect(label.split(".")).toHaveLength(2);

      // Reconstruct: stored underscored form should equal label with
      // the dot swapped for an underscore. This is the no-shape-
      // adapter invariant — storage and display are mechanical
      // transforms of each other, never independent dictionaries.
      const reconstructed = label.replace(".", "_");
      expect(reconstructed).toBe(action);
    }
  });

  it("has exactly 41 entries (matches the Postgres enum value count)", () => {
    // 39 pre-share-links + share_link_created + share_link_revoked.
    expect(Object.keys(EventActionLabel)).toHaveLength(41);
  });
});

describe("EventTargetTypeLabel", () => {
  it("covers every EventTargetType enum value", () => {
    for (const t of Object.values(EventTargetType)) {
      expect(EventTargetTypeLabel).toHaveProperty(t);
      expect(EventTargetTypeLabel[t]).toBeTypeOf("string");
      expect(EventTargetTypeLabel[t].length).toBeGreaterThan(0);
    }
  });

  it("has exactly 9 entries (matches the Postgres enum value count)", () => {
    expect(Object.keys(EventTargetTypeLabel)).toHaveLength(9);
  });
});

describe("EventActorSourceLabel", () => {
  it("covers every EventActorSource enum value", () => {
    for (const s of Object.values(EventActorSource)) {
      expect(EventActorSourceLabel).toHaveProperty(s);
      expect(EventActorSourceLabel[s]).toBeTypeOf("string");
      expect(EventActorSourceLabel[s].length).toBeGreaterThan(0);
    }
  });
});
