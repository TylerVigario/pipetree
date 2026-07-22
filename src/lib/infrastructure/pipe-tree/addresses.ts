/**
 * Per-address derivation: roster, foundation reach, full trace,
 * diagnostic emission. `getAddressStatuses` is the authoritative
 * primitive for the address tier of the pipe-tree query layer — every
 * UI consumer reads from its `AddressStatus[]` output.
 *
 * Specs:
 *   - docs/pipe-tree/addresses-topology-completeness.md § "Address-level diagnostic surface"
 *   - docs/pipe-tree/addresses-laterals-branches.md (entity binding rules)
 *   - docs/pipe-tree/status-diagnostics.md (Status<V, K> primitive)
 */

import prisma from "@/lib/db";
import { AccessPointType, BranchTapObligationLevel, TapObligationLevel } from "@/lib/enum-metadata";
import type { PrismaTx } from "@/lib/submissions/entries/shared";
import type {
  AddressDiagnosticKind,
  AddressStatus,
  BranchStatus,
  BuildingStatus,
  Diagnostic,
  LateralStatus,
  MainlineSegmentStatus,
  PropertyRef,
} from "./types";
import {
  deriveAddressVerdict,
  describeStatus,
  PL_TERMINAL_TYPES,
  TERMINAL_TYPES,
  reachesFoundation,
  reachesAnyTarget,
  resolutionFor,
  resolverFor,
  severityFor,
  strictestMainlineObligation,
} from "./helpers";
import { getLateralStatuses } from "./laterals";
import { getMainlineSegments } from "./mainline";

/**
 * Get per-address derived state for a project. The authoritative
 * per-address surface in the pipe-tree query layer.
 *
 * Each `AddressStatus` implements `Status<V, K>` — carries verdict,
 * description, flat diagnostic list, and per-kind counts. Segments /
 * laterals / branches live on the address as identity-level Status
 * objects; declaring-tap metadata lives inside each (not as wrappers).
 */
export async function getAddressStatuses(
  projectId: number,
  tx: PrismaTx = prisma,
): Promise<{
  addresses: Map<number, AddressStatus>;
  laterals: Map<string, LateralStatus>;
  branches: Map<string, BranchStatus>;
  mainlineSegments: MainlineSegmentStatus[];
}> {
  const { laterals: lateralMap, branches: branchMap } = await getLateralStatuses(projectId, tx);
  const mainlineSegments = await getMainlineSegments(projectId, lateralMap, tx);

  // --- Collect mainline-tap declarations per address ---

  const addressMap = new Map<number, AddressStatus>();

  // Per-address set of lateralIds declared by a mainline tap.
  // Used to emit `lateral_not_inspected` for taps without inspections.
  const declaredLateralIds = new Map<number, Set<string>>();
  // Strictest mainline obligation per address.
  const addressObligationInputs = new Map<number, TapObligationLevel[]>();

  for (const seg of mainlineSegments) {
    for (const tap of seg.taps) {
      const propId = tap.property.id;
      if (!declaredLateralIds.has(propId)) declaredLateralIds.set(propId, new Set());
      if (tap.obligationLevel !== TapObligationLevel.nr) {
        declaredLateralIds.get(propId)!.add(tap.lateralId);
      }
      const obligations = addressObligationInputs.get(propId) ?? [];
      obligations.push(tap.obligationLevel);
      addressObligationInputs.set(propId, obligations);
    }
  }

  // --- Step 0: seed every mainline-tap-declared address ---

  for (const seg of mainlineSegments) {
    for (const tap of seg.taps) {
      ensureAddress(addressMap, tap.property);
    }
  }

  // --- Step 1: route laterals to their addresses ---

  for (const lateral of lateralMap.values()) {
    ensureAddress(addressMap, lateral.property).laterals.push(lateral);
  }

  // --- Step 2: route branches to their destination addresses ---

  for (const branch of branchMap.values()) {
    ensureAddress(addressMap, branch.property).branches.push(branch);
  }

  // --- Step 3: per-address finalize ---

  for (const addr of addressMap.values()) {
    // Set effective obligation level (strictest across all mainline taps)
    const inputs = addressObligationInputs.get(addr.property.id);
    if (inputs && inputs.length > 0) {
      addr.obligationLevel = strictestMainlineObligation(inputs);
    } else {
      addr.obligationLevel = null;
    }

    const isNr = addr.obligationLevel === TapObligationLevel.nr;
    const isPl = addr.obligationLevel === TapObligationLevel.pl;

    // --- Building roster derivation ---
    // NR addresses have no building obligations. Still compute the roster
    // for data display, but foundation_not_reached diagnostic is suppressed
    // below.
    addr.buildings = deriveBuildingRoster(addr);

    // Sort laterals + branches for stable output
    addr.laterals.sort((a, b) =>
      a.lateralId.localeCompare(b.lateralId, undefined, { numeric: true }),
    );
    addr.branches.sort((a, b) =>
      a.branchId.localeCompare(b.branchId, undefined, { numeric: true }),
    );

    // --- Emit flat diagnostics ---
    const diagnostics: Diagnostic<AddressDiagnosticKind>[] = [];
    const counts: Partial<Record<AddressDiagnosticKind, number>> = {};

    const emit = (
      kind: AddressDiagnosticKind,
      target: Diagnostic<AddressDiagnosticKind>["target"],
      ownership: Diagnostic<AddressDiagnosticKind>["ownership"] = "local",
    ): void => {
      diagnostics.push({
        kind,
        severity: severityFor(kind),
        resolver: resolverFor(kind),
        resolution: resolutionFor(kind),
        target,
        ownership,
      });
      counts[kind] = (counts[kind] ?? 0) + 1;
    };

    // 1. Building foundation_not_reached — only at Full obligation
    //    (PL waives Rule 1, NR skips all rules)
    if (!isNr && !isPl) {
      for (const building of addr.buildings) {
        if (!building.hasF) {
          emit("building_foundation_not_reached", {
            scope: "building",
            propertyId: addr.property.id,
            name: building.name,
          });
        }
      }
    }

    // 2. Lateral not_inspected — tap-declared laterals without an inspection
    //    (address has a mainline tap for this lateralId but no LateralStatus
    //    exists in addr.laterals). Suppressed for NR.
    if (!isNr) {
      const declared = declaredLateralIds.get(addr.property.id);
      if (declared) {
        const localLateralIds = new Set(addr.laterals.map((l) => l.lateralId));
        for (const latId of declared) {
          if (!localLateralIds.has(latId)) {
            emit("lateral_not_inspected", {
              scope: "tap-declared-lateral",
              propertyId: addr.property.id,
              lateralId: latId,
            });
          }
        }
      }
    }

    // 3. Lateral-level diagnostics (prefixed, flattened from each lateral's
    //    own diagnostics list). Suppressed for NR except data-integrity.
    for (const lat of addr.laterals) {
      for (const d of lat.diagnostics) {
        const flatKind = `lateral_${d.kind}` as AddressDiagnosticKind;
        // Data-integrity kinds fire regardless of obligation
        const isDataIntegrity = d.kind === "unlinked" || d.kind === "conflicting_declarations";
        if (isNr && !isDataIntegrity) continue;
        emit(flatKind, d.target, "local");
      }

      // Lateral segment diagnostics
      for (const seg of lat.segments) {
        for (const d of seg.diagnostics) {
          const flatKind = `lateral_segment_${d.kind}` as AddressDiagnosticKind;
          if (isNr) continue; // all segment diagnostics are rule-based
          emit(flatKind, d.target, "local");
        }
      }
    }

    // 4. Branch-level diagnostics
    for (const br of addr.branches) {
      const isInbound = br.declaringTaps.every((t) => t.parentPropertyId !== addr.property.id);
      const ownership: Diagnostic<AddressDiagnosticKind>["ownership"] = isInbound
        ? "inbound"
        : "local";
      const notRequested = br.obligationLevel === BranchTapObligationLevel.not_requested;
      for (const d of br.diagnostics) {
        const flatKind = `branch_${d.kind}` as AddressDiagnosticKind;
        // Data integrity always; rule-based suppressed for NR address or NotRequested branch
        const isDataIntegrity =
          d.kind === "unlinked_direct" ||
          d.kind === "unlinked_transitive" ||
          d.kind === "unlinked_rootless_chain" ||
          d.kind === "conflicting_declarations";
        if ((isNr || notRequested) && !isDataIntegrity) continue;
        emit(flatKind, d.target, ownership);
      }

      // Branch segment diagnostics
      for (const seg of br.segments) {
        for (const d of seg.diagnostics) {
          const flatKind = `branch_segment_${d.kind}` as AddressDiagnosticKind;
          if (isNr || notRequested) continue;
          emit(flatKind, d.target, ownership);
        }
      }
    }

    // 5. Outbound branches — branches chain-rooted at one of this
    //    address's laterals but physically at another property. Their
    //    diagnostics bubble to THIS address too (parent's obligation).
    const localLateralKeys = new Set(addr.laterals.map((l) => l.key));
    for (const br of branchMap.values()) {
      // Only outbound — physically elsewhere
      if (br.property.id === addr.property.id) continue;
      // Chain-rooted at one of our laterals?
      const rootedHere = br.declaringTaps.some(
        (t) => t.chainRootLateralKey && localLateralKeys.has(t.chainRootLateralKey),
      );
      if (!rootedHere) continue;
      const notRequested = br.obligationLevel === BranchTapObligationLevel.not_requested;
      for (const d of br.diagnostics) {
        const flatKind = `branch_${d.kind}` as AddressDiagnosticKind;
        const isDataIntegrity =
          d.kind === "unlinked_direct" ||
          d.kind === "unlinked_transitive" ||
          d.kind === "unlinked_rootless_chain" ||
          d.kind === "conflicting_declarations";
        if ((isNr || notRequested) && !isDataIntegrity) continue;
        emit(flatKind, d.target, "outbound");
      }
      for (const seg of br.segments) {
        for (const d of seg.diagnostics) {
          const flatKind = `branch_segment_${d.kind}` as AddressDiagnosticKind;
          if (isNr || notRequested) continue;
          emit(flatKind, d.target, "outbound");
        }
      }
    }

    // 6. Pending entry review — emit for every elected pending entry
    //    anywhere at this address. TODO: could dedupe via entry id; for
    //    now a segment-level `edge_blocked_by_pending_review` implies
    //    this, so only emit entry_pending_review for entries not covered
    //    by a segment block. Simpler: skip — entry_pending_review can
    //    be derived by consumers walking entries if they need it.
    //    Leaving unpopulated for now.

    addr.diagnostics = diagnostics;
    addr.diagnosticCounts = counts;
    addr.status = deriveAddressVerdict(diagnostics);
    addr.statusDescription = describeStatus(addr.status, counts);
  }

  return {
    addresses: addressMap,
    laterals: lateralMap,
    branches: branchMap,
    mainlineSegments,
  };
}

export async function getAddressStatusByPropertyId(
  projectId: number,
  propertyId: number,
  tx: PrismaTx = prisma,
): Promise<AddressStatus | null> {
  const { addresses } = await getAddressStatuses(projectId, tx);
  return addresses.get(propertyId) ?? null;
}

/** Initialize an empty AddressStatus in the map. */
function ensureAddress(
  addressMap: Map<number, AddressStatus>,
  property: PropertyRef,
): AddressStatus {
  let addr = addressMap.get(property.id);
  if (!addr) {
    addr = {
      property,
      laterals: [],
      branches: [],
      buildings: [],
      obligationLevel: null,
      status: "complete",
      statusDescription: "",
      diagnostics: [],
      diagnosticCounts: {},
    };
    addressMap.set(property.id, addr);
  }
  return addr;
}

// ============================================================================
// Building roster derivation
// ============================================================================

/**
 * Derive the building roster at an address with per-building F status.
 *
 * Step 1 — enumerate distinct buildings from local laterals + Requested
 *   branches (NotRequested taps don't contribute — per the spec).
 * Step 2 — per-building F-reach check via graph BFS.
 */
export function deriveBuildingRoster(addr: AddressStatus): BuildingStatus[] {
  const seenNamed = new Set<string>();
  const named: string[] = [];
  let sawNull = false;

  for (const lat of addr.laterals) {
    const lb = normalizeBuilding(lat.building);
    if (lb === null) {
      sawNull = true;
    } else if (!seenNamed.has(lb)) {
      seenNamed.add(lb);
      named.push(lb);
    }
  }

  for (const br of addr.branches) {
    if (br.obligationLevel === BranchTapObligationLevel.not_requested) continue;
    for (const tap of br.declaringTaps) {
      const tb = normalizeBuilding(tap.building);
      const parentB = normalizeBuilding(tap.parentBuilding);
      const sameAddress = tap.parentPropertyId === addr.property.id;

      if (sameAddress) {
        // "Register another building" — only contribute when building differs from parent's
        if (tb === null) continue;
        if (tb === parentB) continue;
        if (!seenNamed.has(tb)) {
          seenNamed.add(tb);
          named.push(tb);
        }
      } else {
        // Inbound cross-address: always contribute
        if (tb === null) {
          sawNull = true;
        } else if (!seenNamed.has(tb)) {
          seenNamed.add(tb);
          named.push(tb);
        }
      }
    }
  }

  const names: (string | null)[] = sawNull ? [null, ...named] : named;
  return names.map((name) => ({
    name,
    hasF: buildingReachesF(addr, name),
  }));
}

/**
 * Normalize a building tag for roster comparison. Empty strings (and
 * whitespace-only strings) collapse to null so an operator's empty
 * `building: ""` and a true-default `building: null` register as the
 * same implicit default building, not two distinct entries. Per the
 * spec (`addresses-topology-completeness.md` Rule 1, building roster).
 */
function normalizeBuilding(b: string | null): string | null {
  if (b === null) return null;
  const trimmed = b.trim();
  return trimmed === "" ? null : trimmed;
}

/**
 * Per-building F-reach check: true iff some lateral or branch serving
 * the named building has a successful path reaching an F access point.
 */
function buildingReachesF(addr: AddressStatus, name: string | null): boolean {
  // Local laterals whose building matches (after normalization both sides)
  for (const lat of addr.laterals) {
    if (normalizeBuilding(lat.building) !== name) continue;
    const allEntries = lat.segments.flatMap((s) => s.entries);
    if (reachesFoundation(allEntries, AccessPointType.M)) return true;
  }

  // Branches at this address (same-address + inbound)
  for (const br of addr.branches) {
    if (br.obligationLevel === BranchTapObligationLevel.not_requested) continue;
    for (const tap of br.declaringTaps) {
      const sameAddress = tap.parentPropertyId === addr.property.id;
      const tb = normalizeBuilding(tap.building);
      const parentB = normalizeBuilding(tap.parentBuilding);
      const effectiveBuilding = sameAddress ? (tb ?? parentB) : tb;
      if (effectiveBuilding !== name) continue;
      const allEntries = br.segments.flatMap((s) => s.entries);
      if (reachesFoundation(allEntries, AccessPointType.B)) return true;
      break; // one tap with matching building is enough to check this branch
    }
  }
  return false;
}

// ============================================================================
// reachesAnyTarget re-export helper for lateral/branch terminal-set checks
// (used by consumers that need to know if a lateral reaches any terminal
// under current obligation — can import from helpers.ts directly)
// ============================================================================

export { reachesAnyTarget, TERMINAL_TYPES, PL_TERMINAL_TYPES };
