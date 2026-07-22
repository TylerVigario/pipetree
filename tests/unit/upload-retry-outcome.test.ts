/**
 * Unit tests for `resolveFailureOutcome` — progress-aware retry
 * accounting (field incident 2026-06-11: a screen-lock / WiFi→LTE
 * handoff window fast-failed five passes in 52 seconds and terminal-
 * failed an upload whose final pass had just landed a chunk).
 */

import { describe, expect, it } from "vitest";
import { resolveFailureOutcome } from "@/lib/uploads/queue";

describe("resolveFailureOutcome", () => {
  it("terminal errors jump straight to failed regardless of progress", () => {
    expect(resolveFailureOutcome({ prevAttempts: 0, isTerminal: true, progressed: true })).toEqual({
      attempts: 7,
      status: "failed",
    });
  });

  it("a pass that landed chunks resets the counter — progress must never kill the row", () => {
    expect(resolveFailureOutcome({ prevAttempts: 6, isTerminal: false, progressed: true })).toEqual(
      { attempts: 0, status: "pending" },
    );
  });

  it("zero-progress transient failures walk the ladder", () => {
    expect(
      resolveFailureOutcome({ prevAttempts: 2, isTerminal: false, progressed: false }),
    ).toEqual({ attempts: 3, status: "pending" });
  });

  it("the seventh consecutive zero-progress pass goes terminal", () => {
    expect(
      resolveFailureOutcome({ prevAttempts: 6, isTerminal: false, progressed: false }),
    ).toEqual({ attempts: 7, status: "failed" });
  });

  it("the 2026-06-11 incident shape now survives: the fifth pass landed a chunk", () => {
    // Literal incident replay: prevAttempts=4 → the fifth pass, which
    // under the old 5-attempt ladder went terminal even though it had
    // just landed chunk 0. New behavior: full fresh runway.
    const incidentPass = resolveFailureOutcome({
      prevAttempts: 4,
      isTerminal: false,
      progressed: true,
    });
    expect(incidentPass.status).toBe("pending");
    expect(incidentPass.attempts).toBe(0);
  });
});
