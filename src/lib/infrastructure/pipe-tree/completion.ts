/**
 * Project-level completion rollup: aggregates address + lateral +
 * branch + mainline completion into a single `ProjectCompletion`
 * shape. Reads from `getAddressStatuses` (the address tier's
 * authoritative output) and applies the work-completion predicate
 * defined in the project-completion spec.
 *
 * Spec: docs/pipe-tree/project-completion.md
 */

import prisma from "@/lib/db";
import type { ProjectCompletion } from "./types";
import type { PrismaTx } from "@/lib/submissions/entries/shared";
import { getAddressStatuses } from "./addresses";
import { isWorkComplete } from "./helpers";
import { TapObligationLevel } from "@/lib/enum-metadata";

/**
 * Project completion stats — mainline-granular, lateral-granular,
 * branch-granular, and address-granular.
 *
 * Address work-completion uses the derived predicate
 * `obligationLevel !== NR && status === "complete"` so NR addresses
 * are excluded from both numerator and denominator. See
 * docs/pipe-tree/project-completion.md.
 */
export async function getProjectCompletion(
  projectId: number,
  tx: PrismaTx = prisma,
): Promise<ProjectCompletion> {
  const { addresses, laterals, branches, mainlineSegments } = await getAddressStatuses(
    projectId,
    tx,
  );

  // --- Mainline stats ---
  let mainlineComplete = 0;
  let mainlineTotalFt = 0;
  for (const seg of mainlineSegments) {
    if (seg.status === "complete") mainlineComplete++;
    mainlineTotalFt += seg.distance;
  }

  // --- Lateral stats: every lateral in the map counts once ---
  // Tap-declared-but-uninspected laterals don't have a LateralStatus
  // (they surface as `lateral_not_inspected` diagnostics at the
  // address level), so we count only actual LateralStatus objects.
  let lateralTotal = 0;
  let lateralComplete = 0;
  let lateralIncomplete = 0;
  let lateralNotStarted = 0;
  let lateralTotalFt = 0;

  for (const lat of laterals.values()) {
    // Skip NR-obligation laterals (waived)
    if (lat.obligationLevel === TapObligationLevel.nr) continue;
    lateralTotal++;
    lateralTotalFt += lat.totalDistance;
    switch (lat.status) {
      case "complete":
        lateralComplete++;
        break;
      case "not_started":
        lateralNotStarted++;
        break;
      default:
        // incomplete, pending_review, unlinked, conflicted → all "incomplete" in stats
        lateralIncomplete++;
    }
  }

  // --- Branch stats: iterate branchMap ---
  let branchTotal = 0;
  let branchComplete = 0;
  let branchTotalFt = 0;
  for (const br of branches.values()) {
    branchTotal++;
    branchTotalFt += br.totalDistance;
    if (br.status === "complete") branchComplete++;
  }

  // --- Address stats (NR excluded) ---
  let addressComplete = 0;
  let addressUnlinked = 0;
  let addressConflicted = 0;
  let addressPendingReview = 0;
  let addressTotal = 0;
  for (const addr of addresses.values()) {
    if (addr.obligationLevel === TapObligationLevel.nr) continue;
    addressTotal++;
    if (isWorkComplete(addr)) addressComplete++;
    if (addr.status === "unlinked") addressUnlinked++;
    if (addr.status === "conflicted") addressConflicted++;
    if (addr.status === "pending_review") addressPendingReview++;
  }
  const addressPct = addressTotal > 0 ? Math.round((addressComplete / addressTotal) * 100) : 0;

  return {
    mainline: {
      total: mainlineSegments.length,
      complete: mainlineComplete,
      totalFt: mainlineTotalFt,
    },
    laterals: {
      total: lateralTotal,
      complete: lateralComplete,
      incomplete: lateralIncomplete,
      notStarted: lateralNotStarted,
      totalFt: lateralTotalFt,
    },
    branches: {
      total: branchTotal,
      complete: branchComplete,
      totalFt: branchTotalFt,
    },
    addresses: {
      total: addressTotal,
      complete: addressComplete,
      unlinked: addressUnlinked,
      conflicted: addressConflicted,
      pendingReview: addressPendingReview,
      completionPct: addressPct,
    },
    completionPct: (() => {
      const pool = addressTotal + mainlineSegments.length;
      const done = addressComplete + mainlineComplete;
      return pool > 0 ? Math.round((done / pool) * 100) : 0;
    })(),
  };
}
