/**
 * Unit tests for `selectNextChainable` — the SW chain step's row
 * picker (batch continuation while the page is frozen). Status
 * discipline is the contract: only `pending` rows may be chained —
 * `uploading`/`completing` belong to a runner pass, `pending_auth`
 * waits for re-login, `failed` waits for the operator.
 */

import { describe, expect, it } from "vitest";
import { selectNextChainable } from "@/lib/uploads/sw-chain";
import type { UploadQueueItem } from "@/lib/uploads/types";

const row = (over: Partial<UploadQueueItem>): UploadQueueItem =>
  ({ localId: "x", status: "pending", createdAt: 0, ...over }) as UploadQueueItem;

describe("selectNextChainable", () => {
  it("picks the oldest pending row", () => {
    const rows = [
      row({ localId: "b", createdAt: 2 }),
      row({ localId: "a", createdAt: 1 }),
      row({ localId: "c", createdAt: 3 }),
    ];
    expect(selectNextChainable(rows)?.localId).toBe("a");
  });

  it("never chains uploading/completing/failed/parked rows", () => {
    const rows = [
      row({ localId: "u", status: "uploading", createdAt: 1 }),
      row({ localId: "c", status: "completing", createdAt: 2 }),
      row({ localId: "f", status: "failed", createdAt: 3 }),
      row({ localId: "p", status: "pending_auth", createdAt: 4 }),
    ];
    expect(selectNextChainable(rows)).toBeUndefined();
  });

  it("returns undefined on an empty queue", () => {
    expect(selectNextChainable([])).toBeUndefined();
  });
});
