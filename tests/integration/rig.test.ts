/**
 * Rig health check. Confirms globalSetup bootstrapped `pipetree_test` and
 * the `test()` wrapper rolls back mutations at the test boundary. Serves
 * as the canary for "the test infrastructure itself is broken" vs "the
 * test logic is broken."
 */

import { test as vitestTest, expect } from "vitest";
import prisma from "@/lib/db";
import { test } from "../helpers/db";

vitestTest("rig boots: settings singleton is seeded", async () => {
  // Closed-set lookups are Postgres enums (no tables to count) and the
  // attachment policy tables collapsed into code-side maps. The
  // seed runner only writes the Settings singleton now; check it exists
  // as a stand-in for "the seed has run."
  const settings = await prisma.settings.findUnique({ where: { id: 1 } });

  expect(settings).not.toBeNull();
});

test("rig rolls back: mutations inside test() do not persist", async (tx) => {
  // Scope to the canary prefix and count through `tx` both times. This rig
  // shares `pipetree_test` with committing API-handler tests that insert
  // their own `test-client-*` rows in parallel, so a global client count
  // races (a concurrent commit between the two reads inflates the delta).
  // The canary prefix isolates the assertion to exactly the row inserted here.
  const canaries = { name: { startsWith: "rollback-canary-" } };
  const before = await tx.client.count({ where: canaries });

  await tx.client.create({
    data: { name: `rollback-canary-${Date.now()}` },
  });

  const inside = await tx.client.count({ where: canaries });
  expect(inside).toBe(before + 1);

  // After this test exits, the sentinel rollback fires. The next assertion
  // runs in a follow-up test below to confirm the row didn't survive.
});

vitestTest("rig rolls back: confirm previous mutation vanished", async () => {
  const matching = await prisma.client.count({
    where: { name: { startsWith: "rollback-canary-" } },
  });
  expect(matching).toBe(0);
});
