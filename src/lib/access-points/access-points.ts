/**
 * Access point type helpers.
 *
 * Access points are the from/to endpoints of an inspection segment.
 * The codes (MH, CO, CB, M, F, B, PL, RV, CAP, EWZ) are the
 * `AccessPointType` Postgres enum members; behavioral metadata (display
 * label, whether the code carries an instance id, per-pipe / per-system
 * applicability) lives in `src/lib/enum-metadata.ts`
 * (`AccessPointTypeMeta`).
 *
 * Mainline: MH 280, CO 5, CB 12, EWZ 1
 * Lateral:  M, F, CO 1, B1, PL, RV, CAP, EWZ 1  (RV = roof-vent, sewer only)
 */

import { AccessPointType, AccessPointTypeMeta } from "@/lib/enum-metadata";

// ============================================================================
// Pipe-type scoping
// ============================================================================

/** Iteration order — matches the legacy `sortOrder` column so the picker
 *  UI renders in the same sequence operators learned. */
const ORDER: readonly AccessPointType[] = [
  AccessPointType.MH,
  AccessPointType.CO,
  AccessPointType.CB,
  AccessPointType.M,
  AccessPointType.F,
  AccessPointType.B,
  AccessPointType.PL,
  AccessPointType.RV,
  AccessPointType.CAP,
  AccessPointType.EWZ,
];

export const MAINLINE_ACCESS_POINT_TYPES: readonly AccessPointType[] = ORDER.filter(
  (t) => AccessPointTypeMeta[t].appliesToMainline,
);

export const LATERAL_ACCESS_POINT_TYPES: readonly AccessPointType[] = ORDER.filter(
  (t) => AccessPointTypeMeta[t].appliesToLateral,
);

// ============================================================================
// Formatting
// ============================================================================

/** Format a `(type, id)` pair for display: `("MH", "280")` → `"MH 280"`,
 *  `("F", "")` → `"F"`, `(null, _)` → `""`. */
export function formatAccessPointById(
  type: AccessPointType | null | undefined,
  id: string | null,
): string {
  if (!type) return "";
  if (!id) return type;
  return `${type} ${id}`;
}
