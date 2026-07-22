/**
 * Shared API types for request/response payloads.
 *
 * These types complement the Prisma-generated model types by defining:
 * - API request body shapes
 * - API response shapes with relations
 * - Common response patterns (errors, success)
 */

// Re-export Prisma model types for convenience
export type { ProjectModel } from "@generated/prisma/models/Project";
export type { TruckModel } from "@generated/prisma/models/Truck";
export type { UserModel } from "@generated/prisma/models/User";

// ============================================================================
// Core Union Types
// ============================================================================

/** User role levels (admin > manager > operator). Re-exported here so
 *  existing API-shape consumers don't need to know the Postgres enum
 *  lives in `@/lib/enum-metadata`. */
export { UserRole } from "@/lib/enum-metadata";
import type { UserRole } from "@/lib/enum-metadata";

// ============================================================================
// Common Response Types
// ============================================================================

/** Standard API error response (RFC 9457 Problem Details) */
export interface ApiError {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
}

/** Generic success response with created/updated ID */
export interface ApiSuccessWithId {
  id: number;
}

// ============================================================================
// Simplified Domain Types (for component props and API responses)
// ============================================================================

/** Project with basic fields */
export interface Project {
  id: number;
  name: string;
}

/** Truck with basic fields */
export interface Truck {
  id: number;
  name: string;
  friendlyName: string | null;
}

/** User with basic fields */
export interface User {
  id: number;
  username: string;
  firstName: string;
  lastName: string;
  email: string;
  role: UserRole;
  active: boolean;
  /**
   * Set when the user first completed the invite flow (or backfilled
   * from createdAt for users that predate the flow). Null means
   * "pending invite — never completed onboarding". Independent of
   * `active` so we can distinguish pending-invite from deactivated.
   * Typed loosely because this field travels both as a Prisma Date
   * (server components loading from the DB) and as an ISO string
   * (API responses after JSON serialization); client callers only
   * ever check truthiness.
   */
  onboardedAt: Date | string | null;

  initials: string;
  truckId: number | null;

  // Notification preferences
  notifyNewSubmissions: boolean;
  notifyReminders: boolean;
}

/** User with truck relation (for admin tables) */
export interface UserWithTruck extends User {
  truck: { id: number; name: string; friendlyName: string | null } | null;
}

// ============================================================================
// Settings Types
// ============================================================================

export interface Settings {
  id: number;
  softCutoffTime: string;
  hardCutoffTime: string;
  appName: string;
  appShortName: string | null;
  appOwner: string | null;
  logoFile: string | null;
  updatedAt: string;
}

// ============================================================================
// Profile Types
// ============================================================================

export interface Profile {
  id: number;
  username: string;
  firstName: string;
  lastName: string;
  email: string;
  role: UserRole;

  initials: string;

  // Notification preferences
  notifyNewSubmissions: boolean;
  notifyReminders: boolean;
}
