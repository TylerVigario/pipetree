/**
 * Unit tests for `runPool` — the bounded-concurrency pool driving
 * parallel chunk PUTs within one upload. The contract the
 * chunk loop relies on: never more than `limit` in flight, every item
 * processed on success, first error stops new launches and rejects
 * after in-flight workers settle.
 */

import { describe, expect, it } from "vitest";
import { runPool } from "@/lib/uploads/queue";

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

describe("runPool", () => {
  it("processes every item exactly once", async () => {
    const seen: number[] = [];
    await runPool([1, 2, 3, 4, 5], 3, async (n) => {
      await tick();
      seen.push(n);
    });
    expect(seen.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
  });

  it("never exceeds the concurrency limit", async () => {
    let inFlight = 0;
    let peak = 0;
    await runPool([1, 2, 3, 4, 5, 6, 7, 8], 3, async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await tick();
      await tick();
      inFlight--;
    });
    expect(peak).toBe(3);
  });

  it("rejects with the FIRST error and stops launching new items", async () => {
    const started: number[] = [];
    await expect(
      runPool([1, 2, 3, 4, 5, 6, 7, 8], 2, async (n) => {
        started.push(n);
        await tick();
        if (n === 2) throw new Error("boom-2");
        if (n === 3) throw new Error("boom-3");
      }),
    ).rejects.toThrow("boom-2");
    // Lanes stop pulling after the first error; far-tail items never start.
    expect(started).not.toContain(8);
  });

  it("lets in-flight workers settle before rejecting (no orphaned work)", async () => {
    const settled: number[] = [];
    await expect(
      runPool([1, 2], 2, async (n) => {
        if (n === 1) {
          await tick();
          throw new Error("boom");
        }
        await tick();
        await tick();
        settled.push(n);
      }),
    ).rejects.toThrow("boom");
    // Item 2 was already in flight when 1 failed — it completes.
    expect(settled).toEqual([2]);
  });

  it("rejects invalid limits instead of hiding caller bugs", async () => {
    // 0/negative would silently degrade; NaN is worse — zero lanes,
    // pool resolves having processed nothing.
    await expect(runPool([1], 0, () => Promise.resolve())).rejects.toThrow(/positive integer/);
    await expect(runPool([1], Number.NaN, () => Promise.resolve())).rejects.toThrow(
      /positive integer/,
    );
  });

  it("handles empty input and limit larger than items", async () => {
    await expect(runPool([], 3, () => Promise.resolve())).resolves.toBeUndefined();
    const seen: number[] = [];
    await runPool([1], 5, (n) => {
      seen.push(n);
      return Promise.resolve();
    });
    expect(seen).toEqual([1]);
  });
});
