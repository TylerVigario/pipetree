/**
 * Shared dev fixture: the three personas + two trucks every dev
 * scenario seed expects to find. Idempotent — upserts by username
 * (users) and name (trucks); safe to call any number of times.
 *
 * Scenario seeds (riverdale, spec-coverage, etc.) call
 * `ensureDevPersonas` at the start so they're self-contained: a
 * fresh DB plus a single scenario command is enough, no implicit
 * dependency on `db:seed:users` having run first. The CLI's
 * `pipetree users:create` is a separate concern — it's for real
 * users with operator-chosen usernames, not these fixture personas.
 */

import type { PrismaClient, Truck, User, UserRole } from "../../generated/prisma/client.js";

export interface DevPersonas {
  admin: User;
  manager: User;
  operator: User;
  truck1: Truck;
  truck2: Truck;
}

export async function ensureDevPersonas(prisma: PrismaClient): Promise<DevPersonas> {
  // Dynamic import — password.ts reads AUTH_PASSWORD_PEPPER at module
  // load time, which means the caller's `dotenv.config()` must have
  // run before the import resolves. Static import would hoist above
  // the caller's env setup.
  const { hashPassword } = await import("../../src/lib/auth/password.js");
  const passwordHash = await hashPassword("password");

  const truck1 = await prisma.truck.upsert({
    where: { name: "Truck 1" },
    update: { friendlyName: "Aries Pathfinder", active: true },
    create: { name: "Truck 1", friendlyName: "Aries Pathfinder", active: true },
  });
  const truck2 = await prisma.truck.upsert({
    where: { name: "Truck 2" },
    update: { friendlyName: "Kummert MicroIBAK", active: true },
    create: { name: "Truck 2", friendlyName: "Kummert MicroIBAK", active: true },
  });

  async function upsertUserAndAccount(args: {
    username: string;
    firstName: string;
    lastName: string;
    name: string;
    email: string;
    initials: string;
    role: UserRole;
    truckId?: number;
    notifyNewSubmissions?: boolean;
  }): Promise<User> {
    const data = {
      firstName: args.firstName,
      lastName: args.lastName,
      name: args.name,
      email: args.email,
      emailVerified: true,
      initials: args.initials,
      role: args.role,
      truckId: args.truckId ?? null,
      active: true,
      notifyNewSubmissions: args.notifyNewSubmissions ?? false,
      notifyReminders: true,
    };
    const user = await prisma.user.upsert({
      where: { username: args.username },
      update: data,
      create: { username: args.username, ...data },
    });
    // Match the canonical credential-account write pattern used in
    // password-reset/accept and invites/accept: narrow by
    // (userId, providerId), not accountId — the schema doesn't
    // enforce accountId uniqueness and the rest of the codebase
    // deliberately doesn't trust it.
    const { count } = await prisma.account.updateMany({
      where: { userId: user.id, providerId: "credential" },
      data: { password: passwordHash },
    });
    if (count === 0) {
      await prisma.account.create({
        data: {
          userId: user.id,
          accountId: String(user.id),
          providerId: "credential",
          password: passwordHash,
        },
      });
    }
    return user;
  }

  const admin = await upsertUserAndAccount({
    username: "admin",
    firstName: "Tyler",
    lastName: "Vigario",
    name: "Tyler Vigario",
    email: "admin@tylervigario.com",
    initials: "TV",
    role: "admin",
    notifyNewSubmissions: true,
  });

  const manager = await upsertUserAndAccount({
    username: "manager",
    firstName: "Maria",
    lastName: "Lopez",
    name: "Maria Lopez",
    email: "manager@tylervigario.com",
    initials: "ML",
    role: "manager",
    notifyNewSubmissions: true,
  });

  const operator = await upsertUserAndAccount({
    username: "operator",
    firstName: "Carlos",
    lastName: "Reyes",
    name: "Carlos Reyes",
    email: "operator@tylervigario.com",
    initials: "CR",
    role: "operator",
    truckId: truck1.id,
  });

  return { admin, manager, operator, truck1, truck2 };
}
