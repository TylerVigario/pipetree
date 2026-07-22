import type { Command } from "commander";
import { UserRole } from "@/lib/enum-metadata";
import prisma from "@/lib/db";
import { hashPassword, validatePassword } from "@/lib/auth/password";
import { confirm, password, select, text } from "../../shared/prompts";

const ROLES = [UserRole.admin, UserRole.manager, UserRole.operator] as const;
type Role = (typeof ROLES)[number];

export interface CreateUserOpts {
  username?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  password?: string;
  role?: string;
  sendInvite?: boolean;
}

export function register(program: Command): void {
  program
    .command("users:create")
    .description("Create a user with a password")
    .option("--username <username>", "username")
    .option("--email <email>", "email")
    .option("--first-name <name>", "first name")
    .option("--last-name <name>", "last name")
    .option("--password <password>", "password (prompted if omitted)")
    .option(`--role <role>`, `role (${ROLES.join("|")})`)
    .option("--send-invite", "email a password-set link instead of prompting (requires SMTP)")
    .action(async (opts: CreateUserOpts) => {
      try {
        await createUser(opts);
      } finally {
        await prisma.$disconnect();
      }
    });
}

/**
 * Run the interactive user-creation flow. Exported for symmetry with
 * other command entry points and for any future caller that wants the
 * in-process variant; `pipetree setup` does NOT call this directly,
 * even though it's the obvious-looking integration point.
 *
 * Why setup shells out instead: setup's process is started by the
 * /usr/bin/pipetree wrapper, which sources `/usr/lib/pipetree/default.env`
 * + `/etc/sysconfig/pipetree` once at exec time. On a first install
 * sysconfig doesn't exist yet — so `DATABASE_URL` comes through as
 * empty string from default.env. `db.ts`'s `?? "<local-default>"`
 * falls back on null/undefined only; empty string passes through and
 * the Prisma adapter caches that empty connection string for the
 * process lifetime. By the time setup is ready to create the admin,
 * sysconfig has been written but this process can't re-source it.
 * Spawning `/usr/bin/pipetree users:create` re-runs the wrapper,
 * which re-sources sysconfig — the subprocess gets a fresh
 * process.env with the real DATABASE_URL and Prisma works correctly.
 *
 * Caller is responsible for `prisma.$disconnect()` when invoking
 * createUser in-process. The action wrapper below handles it; if
 * something else ever imports this function, that's on them.
 */
export async function createUser(opts: CreateUserOpts): Promise<void> {
  if (opts.sendInvite) {
    process.stderr.write("--send-invite is not yet implemented; falling back to prompt.\n");
  }

  const username = opts.username ?? (await text("Username", { validate: nonEmpty }));
  const email = opts.email ?? (await text("Email", { validate: nonEmpty }));
  const firstName = opts.firstName ?? (await text("First name", { validate: nonEmpty }));
  const lastName = opts.lastName ?? (await text("Last name", { validate: nonEmpty }));

  const role: Role = opts.role
    ? resolveRole(opts.role)
    : await select(
        "Role:",
        ROLES.map((r) => ({ value: r, label: r })),
        2, // default to "operator" (3rd option, index 2)
      );

  const pwd = opts.password ?? (await password("Password"));
  const policy = validatePassword(pwd);
  if (!policy.valid) {
    process.stderr.write(`Password does not meet policy: ${policy.error}\n`);
    if (!(await confirm("Continue anyway?"))) {
      process.stderr.write("Aborted.\n");
      process.exit(1);
    }
  }

  const hash = await hashPassword(pwd);
  const initials = (firstName[0] + lastName[0]).toUpperCase();
  const name = `${firstName} ${lastName}`;

  const user = await prisma.user.create({
    data: {
      username,
      firstName,
      lastName,
      email,
      name,
      initials,
      role,
      active: true,
      onboardedAt: new Date(),
      emailVerified: true,
      notifyNewSubmissions: true,
      notifyReminders: true,
    },
  });

  await prisma.account.create({
    data: {
      userId: user.id,
      accountId: String(user.id),
      providerId: "credential",
      password: hash,
    },
  });

  process.stderr.write(`Created user id=${user.id} username=${username} role=${role}\n`);
}

function nonEmpty(value: string): string | null {
  return value.trim() ? null : "Required.";
}

function resolveRole(input: string): Role {
  const normalized = input.toLowerCase();
  if ((ROLES as readonly string[]).includes(normalized)) return normalized as Role;
  process.stderr.write(`Invalid role: ${input}. Use one of ${ROLES.join("|")}.\n`);
  process.exit(1);
}
