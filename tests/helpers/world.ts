/**
 * Baseline world: the boring infrastructure every test needs before it
 * builds its specific scenario. Creates a fresh client, project, user,
 * and truck inside the test's tx. Layered factories (`factories.ts`)
 * build submissions and entries on top of this baseline.
 */

import { randomBytes } from "crypto";
import type { PrismaTx } from "./db";

export interface BaselineWorld {
  clientId: number;
  projectId: number;
  userId: number;
  truckId: number;
}

let counter = 0;
function uniq(): string {
  counter += 1;
  // Globally unique across vitest workers AND files. These API-handler tests
  // COMMIT (no rollback), so rows from earlier files persist for the whole
  // run, and several files build a baseline world in parallel. The worker id
  // separates concurrent workers; the random suffix removes any residual
  // same-instant/same-counter collision — the flake that surfaced as a
  // duplicate Truck/Client `name` (both @unique) once enough integration
  // files ran together. `Date.now()` alone didn't separate same-ms workers.
  const worker = process.env.VITEST_WORKER_ID ?? "0";
  return `${worker}-${counter.toString(36)}-${randomBytes(4).toString("hex")}`;
}

export async function buildBaselineWorld(tx: PrismaTx): Promise<BaselineWorld> {
  const tag = uniq();

  const client = await tx.client.create({
    data: { name: `test-client-${tag}` },
  });

  const project = await tx.project.create({
    data: {
      name: `test-project-${tag}`,
      clientId: client.id,
      latitude: 0,
      longitude: 0,
      city: "Testville",
      state: "CA",
    },
  });

  const truck = await tx.truck.create({
    data: { name: `T-${tag}` },
  });

  const user = await tx.user.create({
    data: {
      username: `op-${tag}`,
      email: `op-${tag}@test.local`,
      firstName: "Op",
      lastName: tag,
      // Full tag, not a 4-char slice: initials is @unique, and the slice
      // collided once data is committed (the counter that makes the tag
      // unique lives at its tail). Harmless under rollback, fatal under the
      // singleton — API handler tests commit.
      initials: tag.toUpperCase(),
      role: "operator",
      truckId: truck.id,
    },
  });

  return {
    clientId: client.id,
    projectId: project.id,
    userId: user.id,
    truckId: truck.id,
  };
}
