/**
 * Pipe Tree Query Layer
 *
 * Derives the infrastructure graph from inspection entries and taps.
 * No new tables — pure queries over SubmissionEntry + MainlineTap +
 * BranchTap.
 *
 * The pipe tree is:
 *   Project → Mainline Segments → Taps → Laterals → Branch Taps → Branches
 *
 * Each node has a completion status derived from inspection entries.
 *
 * The behavior of this layer is specified across docs/pipe-tree/. Each
 * module file (mainline.ts, laterals.ts, addresses.ts, completion.ts,
 * helpers.ts, types.ts) carries a header listing the specs it implements;
 * see docs/README.md for the lifecycle-ordered reading order.
 */

export * from "./types";
export { getMainlineSegments } from "./mainline";
export { getLateralStatuses } from "./laterals";
export {
  getAddressStatuses,
  getAddressStatusByPropertyId,
  deriveBuildingRoster,
} from "./addresses";
export { getProjectCompletion } from "./completion";

// Note: effective-state helpers (effectiveState, providesEdge, etc.)
// live in ./helpers and can be imported directly. They're intentionally
// NOT re-exported through this barrel because pulling the index into a
// client component would drag in the server-only query modules (prisma,
// pg) above. Import from "@/lib/infrastructure/pipe-tree/helpers" instead.
