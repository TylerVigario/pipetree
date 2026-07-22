/**
 * Unit tests for `shouldReportFrozenResume` — the gate that
 * turns "a row sat un-progressing mid-flight and just resumed" into
 * the `upload.frozen-resumed` Sentry capture. Status discipline is
 * the load-bearing part: `pending` rows wait by design (closed-app
 * resume, backoff), and `failed` / `pending_auth` already have their
 * own capture paths — only `uploading` / `completing` staleness means
 * a pathway froze with work in flight.
 */

import { describe, expect, it } from "vitest";
import { shouldReportFrozenResume } from "@/lib/uploads/queue";

const FIVE_MIN = 5 * 60_000;

describe("shouldReportFrozenResume", () => {
  it("reports a stale uploading row", () => {
    expect(shouldReportFrozenResume("uploading", FIVE_MIN + 1)).toBe(true);
  });

  it("reports a stale completing row (freeze during /complete)", () => {
    expect(shouldReportFrozenResume("completing", FIVE_MIN + 1)).toBe(true);
  });

  it("stays quiet under the threshold (slow network is not a freeze)", () => {
    expect(shouldReportFrozenResume("uploading", FIVE_MIN - 1)).toBe(false);
  });

  it("never reports pending — that's a normal closed-app resume, not a frozen pathway", () => {
    expect(shouldReportFrozenResume("pending", FIVE_MIN * 100)).toBe(false);
  });

  it("never reports failed or pending_auth — they have their own capture paths", () => {
    expect(shouldReportFrozenResume("failed", FIVE_MIN * 100)).toBe(false);
    expect(shouldReportFrozenResume("pending_auth", FIVE_MIN * 100)).toBe(false);
  });

  it("honors a custom threshold", () => {
    expect(shouldReportFrozenResume("uploading", 1_001, 1_000)).toBe(true);
    expect(shouldReportFrozenResume("uploading", 999, 1_000)).toBe(false);
  });
});
