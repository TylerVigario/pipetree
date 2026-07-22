import { unstable_cache } from "next/cache";
import prisma from "@/lib/db";
import { UserRole } from "@/lib/enum-metadata";
import { getDisplayName } from "@/lib/name-utils";

// Cache revalidation time in seconds (5 minutes)
const CACHE_REVALIDATE = 300;

// Operator type for UI components
export type CachedOperator = {
  id: number;
  initials: string;
  name: string;
};

// Truck type for UI components
export type CachedTruck = {
  id: number;
  name: string;
  friendlyName: string | null;
};

// Project type for UI components
export type CachedProject = {
  id: number;
  name: string;
  active: boolean;
};

/**
 * Get all active operators (users with role=operator), cached.
 * Use this for dropdown menus and selection lists.
 */
export const getActiveOperators = unstable_cache(
  async (): Promise<CachedOperator[]> => {
    const operators = await prisma.user.findMany({
      where: { active: true, role: UserRole.operator },
      select: { id: true, initials: true, firstName: true, lastName: true },
      orderBy: { initials: "asc" },
    });

    return operators.map((op) => ({
      id: op.id,
      initials: op.initials,
      name: getDisplayName(op),
    }));
  },
  ["active-operators"],
  { revalidate: CACHE_REVALIDATE, tags: ["operators"] },
);

/**
 * Get all active trucks, cached.
 * Use this for dropdown menus and selection lists.
 */
export const getActiveTrucks = unstable_cache(
  async (): Promise<CachedTruck[]> => {
    const trucks = await prisma.truck.findMany({
      where: { active: true },
      select: { id: true, name: true, friendlyName: true },
      orderBy: { name: "asc" },
    });

    return trucks;
  },
  ["active-trucks"],
  { revalidate: CACHE_REVALIDATE, tags: ["trucks"] },
);

/**
 * Get all projects, cached.
 * Use this for dropdown menus and selection lists.
 */
export const getAllProjects = unstable_cache(
  async (): Promise<CachedProject[]> => {
    const projects = await prisma.project.findMany({
      select: { id: true, name: true, active: true },
      orderBy: { name: "asc" },
    });

    return projects;
  },
  ["all-projects"],
  { revalidate: CACHE_REVALIDATE, tags: ["projects"] },
);

// Client type for UI components
export type CachedClient = { id: number; name: string };

/**
 * Get all clients, cached.
 * Use this for dropdown menus and selection lists.
 */
export const getAllClients = unstable_cache(
  async (): Promise<CachedClient[]> => {
    return prisma.client.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
  },
  ["all-clients"],
  { revalidate: CACHE_REVALIDATE, tags: ["clients"] },
);
