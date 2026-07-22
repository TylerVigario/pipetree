/**
 * Unit tests for `appendTraceEvent` — the pure append-with-cap core
 * of the per-upload e2e trace (UploadQueueItem.trace, shipped with
 * /complete, persisted as UploadTrace.clientTrace).
 */

import { describe, expect, it } from "vitest";
import { appendTraceEvent, TRACE_CAP } from "@/lib/uploads/queue";
import type { UploadTraceEvent } from "@/lib/uploads/types";

const ev = (e: string, t = 1000): UploadTraceEvent => ({ t, e });

describe("appendTraceEvent", () => {
  it("appends in order", () => {
    let trace = appendTraceEvent(undefined, ev("enqueue"));
    trace = appendTraceEvent(trace, ev("init"));
    expect(trace.map((x) => x.e)).toEqual(["enqueue", "init"]);
  });

  it("tolerates pre-trace rows (undefined)", () => {
    expect(appendTraceEvent(undefined, ev("a"))).toHaveLength(1);
  });

  it("enforces the cap by dropping the oldest", () => {
    let trace: UploadTraceEvent[] | undefined;
    for (let i = 0; i < TRACE_CAP + 5; i++) {
      trace = appendTraceEvent(trace, ev(`e${i}`, i));
    }
    expect(trace).toHaveLength(TRACE_CAP);
    expect(trace![0].e).toBe("e5"); // oldest five dropped
    expect(trace!.at(-1)!.e).toBe(`e${TRACE_CAP + 4}`);
  });

  it("does not mutate the input array", () => {
    const original = [ev("a")];
    appendTraceEvent(original, ev("b"));
    expect(original).toHaveLength(1);
  });

  it("honors a custom cap", () => {
    const trace = appendTraceEvent([ev("a"), ev("b")], ev("c"), 2);
    expect(trace.map((x) => x.e)).toEqual(["b", "c"]);
  });
});
