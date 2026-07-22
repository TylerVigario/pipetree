/**
 * CLI-side runtime-mode helpers. The pure discriminator
 * (`isRpmInvocation`, `isRpmInvocationUrl`) lives in
 * `src/lib/runtime-mode.ts` so the Next.js server-side
 * `runtime-config.ts` can consume it without depending on cli code.
 * This module re-exports the pure helpers and adds the CLI-only
 * `requireRpmInvocation` action (stderr + process.exit) on top.
 */

export { isRpmInvocation, isRpmInvocationUrl } from "@/lib/runtime-mode";
import { isRpmInvocation } from "@/lib/runtime-mode";

/**
 * Hard-error if this isn't the RPM-installed binary. For subcommands
 * that have NO meaningful dev-mode behavior — every step they take
 * is a `systemctl` call against an RPM-installed unit (`upgrade`
 * orchestrates `pipetree-migrate.service`, `pipetree-seed.service`,
 * and a restart of `pipetree.service`). Commands that have a
 * mixed surface — backup/restore touch both env-driven data (DB,
 * storage) and system state (sysconfig, systemd) — should gate
 * the system-state pieces individually with `isRpmInvocation()`
 * instead of refusing to run at all, so the data-layer half of
 * the workflow (e.g. backup prod, restore to dev for debugging)
 * still works.
 *
 * The rerun directive mirrors the operator's full invocation via
 * `process.argv.slice(2)` — including positional args (e.g.
 * `restore <backup-path>`) and any options. argv[0] is the node
 * binary and argv[1] is the script path (the bundle for an RPM run,
 * the source file for a tsx run); argv[2..] is what the operator
 * typed after `pipetree`. The same slice form holds for both
 * invocation modes.
 */
export function requireRpmInvocation(): void {
  if (isRpmInvocation()) return;
  const userArgs = process.argv.slice(2);
  const cmd = userArgs[0] ?? "<command>";
  const fullArgs = userArgs.join(" ");
  process.stderr.write(
    `✗ pipetree ${cmd} mutates system state (sysconfig, systemd units, or /var/backups/pipetree) ` +
      `and must run from the RPM-installed binary.\n` +
      `  You're running from a dev source-tree. To run this command, use:\n` +
      `    sudo /usr/bin/pipetree ${fullArgs}\n`,
  );
  process.exit(1);
}
