/**
 * Unit tests for `clampUploadProgress` — the per-row progress
 * high-water clamp that keeps the upload bar monotonic.
 *
 * Two mechanisms drive the same upload row (page-runner chunk PUTs +
 * SW Background Fetch byte counter), and Android suspend/resume can
 * make the byte counter momentarily report a stale-low value. Without
 * the clamp the bar bounced (50→100→50→…). The subtle requirement is
 * that the clamp is monotonic *within one forward arc* only: a retry
 * reuses the same `localId` and must restart the bar from 0, so the
 * mark has to reset when the row leaves the arc.
 */

import { describe, expect, it } from "vitest";
import { clampUploadProgress } from "@/lib/uploads/queue";

describe("clampUploadProgress", () => {
  it("advances and records the high-water on rising uploading fractions", () => {
    expect(clampUploadProgress(undefined, "uploading", 0.25)).toEqual({
      progress: 0.25,
      highWater: 0.25,
    });
    expect(clampUploadProgress(0.25, "uploading", 0.5)).toEqual({
      progress: 0.5,
      highWater: 0.5,
    });
  });

  it("clamps a stale-low uploading fraction back up to the high-water", () => {
    // bgReg.uploaded reports a lower value after a suspend/resume.
    expect(clampUploadProgress(1, "uploading", 0.5)).toEqual({
      progress: 1,
      highWater: 1,
    });
  });

  it("raises the mark to 100% at completing even if the final uploading tick fell short", () => {
    // The arc's tail. Start from a sub-1 high-water (BG Fetch finalized
    // at 0.98 without a final 1.0 tick): completing must raise the mark
    // to 1, not merely hold it — otherwise a late `uploading` from a
    // page-runner ⇄ SW race could clamp the bar below 100% after the UI
    // settled there.
    const afterCompleting = clampUploadProgress(0.98, "completing", 1);
    expect(afterCompleting).toEqual({ progress: 1, highWater: 1 });
    // A late, lower uploading after completing stays pinned at 100%.
    expect(clampUploadProgress(afterCompleting.highWater ?? undefined, "uploading", 0.5)).toEqual({
      progress: 1,
      highWater: 1,
    });
  });

  it("resets the mark on pending so a retry of the same row restarts at 0", () => {
    const retry = clampUploadProgress(1, "pending", 0);
    expect(retry).toEqual({ progress: 0, highWater: null });
    // Fresh arc: the next uploading fraction is taken verbatim, not
    // clamped against the prior run's high-water.
    expect(clampUploadProgress(undefined, "uploading", 0.1)).toEqual({
      progress: 0.1,
      highWater: 0.1,
    });
  });

  it("resets the mark on failed and cancelled", () => {
    expect(clampUploadProgress(0.8, "failed", 0)).toEqual({ progress: 0, highWater: null });
    expect(clampUploadProgress(0.8, "cancelled", 0)).toEqual({ progress: 0, highWater: null });
  });

  it("passes complete through and forgets the mark", () => {
    expect(clampUploadProgress(1, "complete", 1)).toEqual({ progress: 1, highWater: null });
  });
});
