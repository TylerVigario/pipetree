import type { Command } from "commander";
import prisma from "@/lib/db";
import { auditCli } from "../../shared/audit";
import { confirm } from "../../shared/prompts";

interface DeleteOpts {
  id?: string;
  username?: string;
  email?: string;
  force?: boolean;
}

export function register(program: Command): void {
  program
    .command("users:delete")
    .description("Delete a user (cascades through owned records)")
    .option("--id <id>", "user id")
    .option("--username <username>", "username")
    .option("--email <email>", "email")
    .option("--force", "skip confirmation")
    .action(async (opts: DeleteOpts) => {
      try {
        await run(opts);
      } finally {
        await prisma.$disconnect();
      }
    });
}

async function run(opts: DeleteOpts): Promise<void> {
  const where = resolveWhere(opts);
  const user = await prisma.user.findUnique({
    where,
    select: { id: true, username: true, email: true, name: true, role: true },
  });

  if (!user) {
    process.stderr.write("No matching user found.\n");
    process.exit(1);
  }

  process.stderr.write(
    `Will delete: id=${user.id} username=${user.username} email=${user.email} role=${user.role}\n`,
  );
  process.stderr.write(
    "All submissions, drafts, audit entries, and uploaded files owned by this user cascade with the delete and cannot be recovered.\n",
  );

  if (!opts.force && !(await confirm("Proceed?"))) {
    process.stderr.write("Aborted.\n");
    return;
  }

  await prisma.user.delete({ where: { id: user.id } });
  auditCli("users:delete", {
    user_id: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
  });
  process.stderr.write(`Deleted user id=${user.id}.\n`);
}

function resolveWhere(opts: DeleteOpts): { id: number } | { username: string } | { email: string } {
  const provided = [opts.id, opts.username, opts.email].filter(Boolean).length;
  if (provided !== 1) {
    process.stderr.write("Provide exactly one of --id, --username, or --email.\n");
    process.exit(1);
  }
  if (opts.id) {
    const id = Number(opts.id);
    if (!Number.isInteger(id) || id <= 0) {
      process.stderr.write(`--id must be a positive integer (got "${opts.id}").\n`);
      process.exit(1);
    }
    return { id };
  }
  if (opts.username) return { username: opts.username };
  return { email: opts.email! };
}
