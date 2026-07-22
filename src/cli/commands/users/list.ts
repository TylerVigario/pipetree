import type { Command } from "commander";
import { UserRole } from "@/lib/enum-metadata";
import prisma from "@/lib/db";
import { table } from "../../shared/prompts";

const ROLES = [UserRole.admin, UserRole.manager, UserRole.operator] as const;
type Role = (typeof ROLES)[number];

interface ListOpts {
  role?: string;
  active?: string;
  inactive?: boolean;
  json?: boolean;
}

export function register(program: Command): void {
  program
    .command("users:list")
    .description("List users")
    .option(`--role <role>`, `filter by role (${ROLES.join("|")})`)
    .option("--inactive", "include inactive users (default: active only)")
    .option("--json", "output as JSON instead of a table")
    .action(async (opts: ListOpts) => {
      try {
        await run(opts);
      } finally {
        await prisma.$disconnect();
      }
    });
}

async function run(opts: ListOpts): Promise<void> {
  const role = opts.role ? resolveRole(opts.role) : undefined;

  const users = await prisma.user.findMany({
    where: {
      ...(role ? { role } : {}),
      ...(opts.inactive ? {} : { active: true }),
    },
    select: {
      id: true,
      username: true,
      email: true,
      name: true,
      role: true,
      active: true,
    },
    orderBy: [{ role: "asc" }, { username: "asc" }],
  });

  if (opts.json) {
    process.stdout.write(JSON.stringify(users, null, 2) + "\n");
    return;
  }

  if (users.length === 0) {
    process.stderr.write("No users found.\n");
    return;
  }

  const rows = users.map((u) => ({
    id: String(u.id),
    username: u.username,
    email: u.email,
    name: u.name,
    role: u.role,
    active: u.active ? "yes" : "no",
  }));

  process.stdout.write(table(rows) + "\n");
  process.stderr.write(`\n${users.length} user${users.length === 1 ? "" : "s"}.\n`);
}

function resolveRole(input: string): Role {
  const normalized = input.toLowerCase();
  if ((ROLES as readonly string[]).includes(normalized)) return normalized as Role;
  process.stderr.write(`Invalid role: ${input}. Use one of ${ROLES.join("|")}.\n`);
  process.exit(1);
}
