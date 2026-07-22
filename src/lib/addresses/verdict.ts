/**
 * Shared verdict + action-tag derivation for the addresses tab and
 * the address detail page. Both surfaces consume the same primitives
 * to stay in sync.
 *
 * Pure functions and string constants only — no React, no JSX.
 */

import type {
  AddressDiagnosticKind,
  AddressStatus,
  AddressVerdict,
} from "@/lib/infrastructure/pipe-tree";
import { TapObligationLevel } from "@/lib/enum-metadata";

export type VerdictTone = "done" | "attention" | "blocked" | "pending";

export interface Verdict {
  tone: VerdictTone;
  text: string;
}

export const VERDICT_STYLES: Record<VerdictTone, { icon: string; className: string }> = {
  done: { icon: "✓", className: "text-green-700" },
  attention: { icon: "⚠", className: "text-amber-700" },
  blocked: { icon: "⛔", className: "text-red-700" },
  pending: { icon: "?", className: "text-gray-400" },
};

/**
 * Minimum address-completeness shape needed for verdict/tag derivation.
 * Both AddressStatus (server-side) and its serialization (client-side)
 * satisfy this — duck-typed so callers don't have to normalize.
 */
export interface AddressFlags {
  status: AddressVerdict;
  statusDescription: string;
  obligationLevel: TapObligationLevel | null;
  diagnosticCounts: Partial<Record<AddressDiagnosticKind, number>>;
  buildings: Array<{ name: string | null; hasF: boolean }>;
}

/**
 * Is this address work-complete? Combines scope with verdict — NR
 * addresses are never work-complete regardless of verdict.
 */
export function isAddressDone(flags: AddressFlags): boolean {
  return flags.obligationLevel !== TapObligationLevel.nr && flags.status === "complete";
}

/**
 * One-line verdict describing the address's state.
 *
 * Priority (first match wins):
 *   1. NR obligation — out of scope
 *   2. conflicted — data integrity, blocks everything
 *   3. unlinked — data integrity, orphan children
 *   4. done — work-complete
 *   5. pending_review — PM-unblockable
 *   6. incomplete — specific kind details from diagnosticCounts
 */
export function deriveVerdict(flags: AddressFlags): Verdict {
  if (flags.obligationLevel === TapObligationLevel.nr) {
    return { tone: "pending", text: "Not requested" };
  }
  if (flags.status === "conflicted") {
    return { tone: "blocked", text: "Conflicting declarations" };
  }
  if (flags.status === "unlinked") {
    const unlinkedLateral = flags.diagnosticCounts["lateral_unlinked"] ?? 0;
    const unlinkedBranch =
      (flags.diagnosticCounts["branch_unlinked_direct"] ?? 0) +
      (flags.diagnosticCounts["branch_unlinked_transitive"] ?? 0) +
      (flags.diagnosticCounts["branch_unlinked_rootless_chain"] ?? 0);
    if (unlinkedLateral > 0 && unlinkedBranch === 0) {
      return { tone: "blocked", text: "No mainline tap" };
    }
    if (unlinkedBranch > 0 && unlinkedLateral === 0) {
      const n = unlinkedBranch;
      return {
        tone: "attention",
        text: `${n} unlinked branch${n === 1 ? "" : "es"} pending review`,
      };
    }
    return { tone: "attention", text: "Unlinked items pending review" };
  }
  if (isAddressDone(flags)) {
    const buildings = flags.buildings;
    if (buildings.length <= 1) return { tone: "done", text: "Done" };
    return { tone: "done", text: `Done · ${buildings.length} buildings` };
  }
  if (flags.status === "pending_review") {
    return { tone: "pending", text: "Pending PM review" };
  }
  if (flags.status === "not_started") {
    return { tone: "pending", text: "No inspections yet" };
  }
  // incomplete — pick the most informative detail line
  const foundationMissing = flags.diagnosticCounts["building_foundation_not_reached"] ?? 0;
  if (foundationMissing > 0) {
    const missing = flags.buildings.filter((b) => !b.hasF);
    const named = missing.map((b) => b.name).filter((n): n is string => !!n);
    if (named.length > 0) {
      return { tone: "attention", text: `${named.join(", ")} — Foundation not reached` };
    }
    return { tone: "attention", text: "Foundation not reached" };
  }
  const notInspectedLat = flags.diagnosticCounts["lateral_not_inspected"] ?? 0;
  const notInspectedBr = flags.diagnosticCounts["branch_not_inspected"] ?? 0;
  const endpointLat = flags.diagnosticCounts["lateral_endpoint_not_reached"] ?? 0;
  const endpointBr = flags.diagnosticCounts["branch_endpoint_not_reached"] ?? 0;
  const parts: string[] = [];
  const incomplLat = notInspectedLat + endpointLat;
  const incomplBr = notInspectedBr + endpointBr;
  if (incomplLat > 0) {
    parts.push(`${incomplLat} lateral${incomplLat === 1 ? "" : "s"} incomplete`);
  }
  if (incomplBr > 0) {
    parts.push(`${incomplBr} branch${incomplBr === 1 ? "" : "es"} incomplete`);
  }
  return {
    tone: "attention",
    text: parts.length > 0 ? parts.join(" · ") : "Incomplete",
  };
}

/**
 * Convenience: pass a full AddressStatus; it satisfies AddressFlags.
 */
export function deriveVerdictForAddress(addr: AddressStatus): Verdict {
  return deriveVerdict(addr);
}
