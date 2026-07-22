import { Command } from "commander";
import * as Sentry from "@sentry/node";
import { APP_VERSION } from "@/lib/app-version";
import { registerUsers } from "./commands/users";
import { registerImages } from "./commands/images";
import { registerNotifications } from "./commands/notifications";
import { registerUploads } from "./commands/uploads";
import { registerFiles } from "./commands/files";
import { registerSubmissions } from "./commands/submissions";
import { register as registerBackup } from "./commands/backup";
import { register as registerBrand } from "./commands/brand";
import { register as registerRestore } from "./commands/restore";
import { register as registerSetup } from "./commands/setup";
import { register as registerSecret } from "./commands/secret";
import { register as registerStatus } from "./commands/status";

/**
 * Construct the CLI program without parsing argv. The entry point
 * (`src/cli/index.ts`) calls `parseAsync()` to actually run; build
 * tooling imports this directly to introspect registered subcommands
 * without triggering execution.
 */
export function createProgram(): Command {
  const program = new Command();
  program
    .name("pipetree")
    .description("pipetree operational CLI")
    .version(APP_VERSION, "-v, --version", "show CLI version")
    .showHelpAfterError();

  // Tag every CLI invocation with the subcommand name. Without this,
  // Sentry events from `pipetree notifications:dispatch` and
  // `pipetree uploads:sweep` group together as "CLI threw" — but the
  // ops response is very different (a nightly digest failing vs a
  // 5-min sweep failing), so we want to filter them apart in the
  // dashboard. preAction fires after commander resolves the action
  // handler but before it runs, so the tag is set on the current
  // scope by the time the action's code executes; uncaught throws
  // pick it up via Sentry's default global handlers.
  program.hook("preAction", (_thisCommand, actionCommand) => {
    Sentry.setTag("cli.command", actionCommand.name());
  });

  registerSetup(program);
  registerSecret(program);
  registerStatus(program);
  registerBackup(program);
  registerRestore(program);
  registerBrand(program);
  registerUsers(program);
  registerImages(program);
  registerNotifications(program);
  registerUploads(program);
  registerFiles(program);
  registerSubmissions(program);

  return program;
}
