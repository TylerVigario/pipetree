/**
 * Pure-core tests for the upload black box (src/lib/uploads/black-box.ts):
 * ring-buffer append, death classification, and dead-context detection.
 * The DOM shell (localStorage, listeners, Sentry captures) is thin by
 * design and exercised in the field — these pin the decision logic.
 */

import { describe, expect, it } from "vitest";
import {
  appendToRing,
  classifyDeath,
  detectDeadContexts,
  formatJournalLine,
  type JournalEntry,
  type SentinelEntry,
} from "@/lib/uploads/black-box";

function entry(overrides: Partial<JournalEntry> = {}): JournalEntry {
  return { t: 1000, tab: "tab1", e: "emit.uploading", v: "visible", o: true, ...overrides };
}

function sentinel(overrides: Partial<SentinelEntry> = {}): SentinelEntry {
  return {
    tab: "dead1",
    armedAt: 1_000,
    lastBeatAt: 5_000,
    vis: "visible",
    online: true,
    active: 1,
    cleanExit: false,
    ...overrides,
  };
}

describe("appendToRing", () => {
  it("starts a fresh ring from null", () => {
    const raw = appendToRing(null, entry(), 10);
    expect(JSON.parse(raw)).toHaveLength(1);
  });

  it("appends in order", () => {
    let raw = appendToRing(null, entry({ e: "a" }), 10);
    raw = appendToRing(raw, entry({ e: "b" }), 10);
    const parsed = JSON.parse(raw) as JournalEntry[];
    expect(parsed.map((p) => p.e)).toEqual(["a", "b"]);
  });

  it("enforces the cap by dropping the oldest", () => {
    let raw: string | null = null;
    for (let i = 0; i < 7; i++) raw = appendToRing(raw, entry({ e: `e${i}` }), 5);
    const parsed = JSON.parse(raw!) as JournalEntry[];
    expect(parsed).toHaveLength(5);
    expect(parsed[0].e).toBe("e2");
    expect(parsed.at(-1)!.e).toBe("e6");
  });

  it("recovers from corrupt prior state", () => {
    const raw = appendToRing("{not json", entry({ e: "fresh" }), 10);
    const parsed = JSON.parse(raw) as JournalEntry[];
    expect(parsed.map((p) => p.e)).toEqual(["fresh"]);
  });

  it("recovers from non-array prior state", () => {
    const raw = appendToRing('{"a":1}', entry({ e: "fresh" }), 10);
    expect((JSON.parse(raw) as JournalEntry[]).map((p) => p.e)).toEqual(["fresh"]);
  });
});

describe("classifyDeath", () => {
  it("clean exit wins regardless of visibility", () => {
    expect(classifyDeath(sentinel({ cleanExit: true, vis: "visible" }))).toBe("clean-exit");
    expect(classifyDeath(sentinel({ cleanExit: true, vis: "hidden" }))).toBe("clean-exit");
  });

  it("no pagehide + visible = the crash class", () => {
    expect(classifyDeath(sentinel({ vis: "visible" }))).toBe("crash-visible");
  });

  it("no pagehide + hidden = background eviction", () => {
    expect(classifyDeath(sentinel({ vis: "hidden" }))).toBe("evicted-hidden");
  });
});

describe("detectDeadContexts", () => {
  const NOW = 100_000;

  it("reports a stale foreign entry and removes it from the map", () => {
    const raw = JSON.stringify({ dead1: sentinel({ lastBeatAt: NOW - 120_000 }) });
    const { reports, nextRaw } = detectDeadContexts(raw, NOW, "me");
    expect(reports).toHaveLength(1);
    expect(reports[0].kind).toBe("crash-visible");
    expect(JSON.parse(nextRaw)).toEqual({});
  });

  it("leaves fresh entries (live sibling tabs) alone", () => {
    const fresh = sentinel({ tab: "live1", lastBeatAt: NOW - 5_000 });
    const raw = JSON.stringify({ live1: fresh });
    const { reports, nextRaw } = detectDeadContexts(raw, NOW, "me");
    expect(reports).toHaveLength(0);
    expect(JSON.parse(nextRaw)).toEqual({ live1: fresh });
  });

  it("never reports its own tab, even when stale", () => {
    const own = sentinel({ tab: "me", lastBeatAt: NOW - 120_000 });
    const raw = JSON.stringify({ me: own });
    const { reports, nextRaw } = detectDeadContexts(raw, NOW, "me");
    expect(reports).toHaveLength(0);
    expect(JSON.parse(nextRaw)).toEqual({ me: own });
  });

  it("classifies per entry across a mixed map", () => {
    const raw = JSON.stringify({
      crashed: sentinel({ tab: "crashed", lastBeatAt: NOW - 120_000, vis: "visible" }),
      evicted: sentinel({ tab: "evicted", lastBeatAt: NOW - 120_000, vis: "hidden" }),
      clean: sentinel({ tab: "clean", lastBeatAt: NOW - 120_000, cleanExit: true }),
      live: sentinel({ tab: "live", lastBeatAt: NOW - 1_000 }),
    });
    const { reports, nextRaw } = detectDeadContexts(raw, NOW, "me");
    const kinds = reports.map((r) => r.kind).sort();
    expect(kinds).toEqual(["clean-exit", "crash-visible", "evicted-hidden"]);
    expect(Object.keys(JSON.parse(nextRaw) as Record<string, unknown>)).toEqual(["live"]);
  });

  it("tolerates corrupt sentinel state", () => {
    const { reports, nextRaw } = detectDeadContexts("][", NOW, "me");
    expect(reports).toHaveLength(0);
    expect(JSON.parse(nextRaw)).toEqual({});
  });

  it("tolerates null sentinel state", () => {
    const { reports } = detectDeadContexts(null, NOW, "me");
    expect(reports).toHaveLength(0);
  });

  it("rejects an array sentinel map (no numeric-index iteration)", () => {
    const { reports, nextRaw } = detectDeadContexts('[{"a":1},{"b":2}]', NOW, "me");
    expect(reports).toHaveLength(0);
    expect(JSON.parse(nextRaw)).toEqual({});
  });

  it("drops malformed per-tab entries instead of throwing (clears bad state)", () => {
    const raw = JSON.stringify({
      nullish: null,
      primitive: 42,
      partial: { tab: "partial" }, // missing lastBeatAt etc.
      arr: [1, 2],
      good: sentinel({ tab: "good", lastBeatAt: NOW - 120_000 }),
    });
    const { reports, nextRaw } = detectDeadContexts(raw, NOW, "me");
    // The one valid stale entry reports; every malformed entry is
    // gone from the next map — a corrupt entry must never survive to
    // re-fail detection on the next boot.
    expect(reports).toHaveLength(1);
    expect(reports[0].sentinel.tab).toBe("good");
    expect(JSON.parse(nextRaw)).toEqual({});
  });
});

describe("formatJournalLine", () => {
  // The tail is pre-stringified before it rides in a Sentry context —
  // nested OBJECTS get flattened to "[Object]" by normalizeDepth
  // (which blinded every capture before this existed); primitive
  // strings survive verbatim. These pin the line format the Sentry UI
  // (and the next crash hunt) will read.

  it("renders time relative to arming, tab, event, vis, online, and data", () => {
    const line = formatJournalLine(
      {
        t: 43_312,
        tab: "72342acd",
        e: "emit.uploading",
        v: "visible",
        o: true,
        d: { p: 40, h: 812 },
      },
      1_000,
    );
    expect(line).toBe('+42.3s [72342acd] emit.uploading vis=visible online=1 {"p":40,"h":812}');
  });

  it("omits the data suffix when the entry has none", () => {
    const line = formatJournalLine(
      { t: 1_500, tab: "ab", e: "vis.hidden", v: "hidden", o: false },
      1_000,
    );
    expect(line).toBe("+0.5s [ab] vis.hidden vis=hidden online=0");
  });

  it("tolerates entries recorded before arming (negative offset)", () => {
    const line = formatJournalLine(
      { t: 400, tab: "ab", e: "detector.reported", v: "visible", o: true },
      1_000,
    );
    expect(line).toMatch(/^-0\.6s /);
  });
});

describe("sentinel heap fields", () => {
  it("old persisted entries without heap fields still classify (guard tolerance)", () => {
    const { reports } = detectDeadContexts(
      JSON.stringify({ dead1: sentinel() }),
      1_000_000,
      "live-tab",
    );
    expect(reports).toHaveLength(1);
    expect(reports[0].sentinel.heapMB).toBeUndefined();
  });

  it("heap fields survive the round-trip when present", () => {
    const { reports } = detectDeadContexts(
      JSON.stringify({ dead1: sentinel({ heapMB: 812, heapLimitMB: 1024 }) }),
      1_000_000,
      "live-tab",
    );
    expect(reports[0].sentinel.heapMB).toBe(812);
    expect(reports[0].sentinel.heapLimitMB).toBe(1024);
  });
});
