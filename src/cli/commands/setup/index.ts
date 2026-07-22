import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Command } from "commander";
import prisma from "@/lib/db";
import { UserRole } from "@/lib/enum-metadata";
import { confirm, text } from "../../shared/prompts";
import { isRpmInvocation } from "../../shared/runtime-mode";
import { systemctlIsActive, systemctlRun } from "../../shared/systemctl";

/**
 * First-time environment bootstrap.
 *
 * Two operating modes, auto-detected from the running process's
 * install location (NOT from the presence of the RPM on the host —
 * see `isRpmInvocation` for why):
 *
 *   - **RPM invocation** (the running script lives at
 *     `/usr/share/pipetree/bin/pipetree.js`). Template defaults to
 *     `/usr/lib/pipetree/default.env`, output defaults to
 *     `/etc/sysconfig/pipetree` at 0o640 root:pipetree, and after
 *     writing the env file the command offers to run
 *     `systemctl start <pkg>-migrate`, `<pkg>-seed`, then
 *     `enable --now <pkg>` so first-install setup is a single command.
 *     Requires root.
 *
 *   - **Dev-tree invocation** (`tsx src/cli/index.ts`,
 *     `npm run pipetree`). Template defaults to `./.env.example`,
 *     output defaults to `./.env`. No systemctl orchestration —
 *     re-running just audits + edits the local env file in place.
 *     Pass `--output -` to print to stdout instead (useful for
 *     previewing). Runs identically on a dev-only host AND on a
 *     prod host that also has the RPM installed — the detection
 *     answers "where is THIS process running from" rather than
 *     "is the RPM installed somewhere on this host".
 *
 * Explicit `--template` / `--output` overrides the auto-detection in
 * either mode.
 *
 * Resolution logic per-key in the template:
 *
 *   - If KEY is in SECRET_KEYS, auto-generate a fresh 32-byte hex
 *     secret. Operators never see or copy-paste these.
 *   - If VALUE contains `your-` or `generate-with` placeholders,
 *     prompt for a real value.
 *   - If VALUE is empty and KEY is required, prompt.
 *   - Otherwise VALUE is a concrete default; offer it as the prompt
 *     default (operator presses enter to accept).
 *
 * Commented-out `# KEY=value` lines in the TEMPLATE are skipped —
 * those are optional / example-only vars that the template documents
 * but doesn't force the operator to set.
 *
 * Re-running setup on an existing env file is idempotent, lossless,
 * and supports audit + edit:
 *
 *   - The EXISTING output file is preserved line-by-line. Every
 *     comment, blank line, and key-value pair stays — including
 *     keys not mentioned in the current template (operator
 *     additions, settings carried over from an older release that
 *     dropped the var, etc.). Only template-known keys are edited
 *     in place; novel keys get appended.
 *   - Non-secret template keys with an existing value get prompted
 *     with the existing value as the default. Operator presses
 *     enter to keep, types to change. Lets the operator audit
 *     current config (see what's set) and rotate specific values
 *     without editing the file by hand or losing other state.
 *   - Secret keys (auto-generated 32-byte hex) are NEVER auto-rotated
 *     on re-run and their existing values are NEVER shown in the
 *     prompt (would leak through terminal scrollback / shell history).
 *     Preserved silently and reported in a summary line. Pass
 *     `--rotate` to regenerate every secret key.
 *   - Newly-introduced template keys since the file was last written
 *     get prompted and appended — re-running after a release that
 *     adds a new required var just asks about the new one.
 *
 * `--non-interactive` fails fast if any prompt would be needed (for
 * ansible / automation). On RPM hosts it also skips the systemctl
 * orchestration prompt and prints the equivalent commands instead.
 */

const RPM_TEMPLATE_PATH = "/usr/lib/pipetree/default.env";
const RPM_SYSCONFIG_PATH = "/etc/sysconfig/pipetree";
const DEV_ENV_PATH = ".env";

// Keys that get auto-generated crypto secrets. Explicit list over
// heuristics so a future key named like FOO_SECRET_KEY isn't silently
// given a random value when the operator meant to paste an API key.
const SECRET_KEYS = new Set(["BETTER_AUTH_SECRET", "AUTH_PASSWORD_PEPPER"]);

// Template values that indicate "operator needs to fill this in."
// Match the conventions in .env.example.
const PLACEHOLDER_PATTERNS = [/your-/, /generate-with/];

interface SetupOpts {
  output?: string;
  template?: string;
  nonInteractive?: boolean;
  rotate?: boolean;
}

export function register(program: Command): void {
  program
    .command("setup")
    .description("Generate or update the environment file for a first-time or incremental deploy")
    .option("--output <path>", "write to this file instead of the auto-detected default")
    .option("--template <path>", "use this template instead of the auto-detected default")
    .option("--rotate", "regenerate auto-generated secrets even if they're already set")
    .option(
      "--non-interactive",
      "fail if any prompt would be required; skip systemctl orchestration",
    )
    .action(async (opts: SetupOpts) => {
      await run(opts);
    });
}

interface TemplateEntry {
  key: string;
  value: string;
}

/**
 * Existing-file parse representation. Preserves every line in order —
 * comments, blank lines, and KEY=value pairs — so re-run rewrites
 * are lossless. The template parser is narrower (template entries
 * drive the prompt flow); this one is structural.
 */
type FileLine = { kind: "raw"; text: string } | { kind: "value"; key: string; value: string };

function parseTemplate(src: string): TemplateEntry[] {
  const entries: TemplateEntry[] = [];
  for (const line of src.split(/\r?\n/)) {
    // Skip blank lines + commented-out optional vars
    if (!line || line.startsWith("#")) continue;
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (!match) continue;
    entries.push({ key: match[1], value: match[2] });
  }
  return entries;
}

function parseFile(src: string): FileLine[] {
  const lines: FileLine[] = [];
  const rawLines = src.split(/\r?\n/);
  // Drop the empty trailing entry produced by a final newline so we
  // don't preserve a phantom blank line on round-trip.
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === "") {
    rawLines.pop();
  }
  for (const line of rawLines) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (match) {
      lines.push({ kind: "value", key: match[1], value: match[2] });
    } else {
      lines.push({ kind: "raw", text: line });
    }
  }
  return lines;
}

function serializeFile(lines: FileLine[]): string {
  return lines.map((l) => (l.kind === "value" ? `${l.key}=${l.value}` : l.text)).join("\n") + "\n";
}

function isPlaceholder(value: string): boolean {
  return PLACEHOLDER_PATTERNS.some((p) => p.test(value));
}

function hex(): string {
  return randomBytes(32).toString("hex");
}

async function run(opts: SetupOpts): Promise<void> {
  const isRpm = isRpmInvocation();

  // Snapshot whether sysconfig existed BEFORE setup writes anything.
  // Load-bearing for the admin-creation offer: on first install,
  // sysconfig is missing, the pipetree wrapper sourced default.env
  // (which ships DATABASE_URL="" empty), and Node started with an
  // empty connection string in process.env. src/lib/db.ts uses `?? "<local-default>"`
  // which falls back on null/undefined ONLY — empty string passes
  // through and the Prisma adapter caches an unreachable connection
  // for the process lifetime. Even after `setup` writes the real
  // sysconfig and starts the systemd units (each loads its own
  // EnvironmentFile=, so they're fine), this Node process still has
  // the broken adapter — `prisma.user.count(...)` fails, the
  // try/catch swallows, the prompt silently disappears.
  //
  // Snapshotting at the top lets us branch: sysconfig was absent
  // (first install) → unconditionally offer (no DB query); sysconfig
  // existed (re-run) → query for existing admins (Prisma is fine
  // because the operator's env was real when the process started).
  const sysconfigExistedAtStart = existsSync(RPM_SYSCONFIG_PATH);

  const templatePath = opts.template
    ? resolve(opts.template)
    : isRpm
      ? RPM_TEMPLATE_PATH
      : resolve(".env.example");
  if (!existsSync(templatePath)) {
    process.stderr.write(`✗ Template not found at ${templatePath}\n`);
    process.exit(1);
  }
  const template = parseTemplate(readFileSync(templatePath, "utf8"));

  // Output destination. Explicit --output wins. `--output -` forces
  // stdout (standard UNIX convention) — useful when the operator
  // wants to preview the env file before writing it. Otherwise infer
  // from the running process's location: an RPM invocation writes to
  // /etc/sysconfig/pipetree (root-owned, strict perms); a dev-tree
  // invocation writes to ./.env in the project root.
  const outPath =
    opts.output === "-" ? undefined : (opts.output ?? (isRpm ? RPM_SYSCONFIG_PATH : DEV_ENV_PATH));

  // Read existing output file structurally — every line preserved
  // (comments, blanks, KEY=value, non-template keys). The merge
  // updates template-known keys in place and appends novel ones;
  // operator additions (SMTP details set manually, custom flags
  // outside the template, etc.) survive unchanged.
  const existingLines: FileLine[] =
    outPath && existsSync(outPath) ? parseFile(readFileSync(outPath, "utf8")) : [];
  const existingByKey = new Map<string, string>();
  for (const line of existingLines) {
    if (line.kind === "value") existingByKey.set(line.key, line.value);
  }

  const resolvedByKey = new Map<string, string>();
  const generatedSecrets: string[] = [];
  const preservedSecrets: string[] = [];
  const prompted: string[] = [];

  for (const entry of template) {
    const existing = existingByKey.get(entry.key);
    const hasExisting = existing !== undefined && existing !== "" && !isPlaceholder(existing);

    // Secrets: never display in prompts (would leak through terminal
    // scrollback / shell history), never auto-rotate. --rotate is the
    // only path to regenerate.
    if (SECRET_KEYS.has(entry.key)) {
      if (hasExisting && !opts.rotate) {
        resolvedByKey.set(entry.key, existing);
        preservedSecrets.push(entry.key);
        continue;
      }
      resolvedByKey.set(entry.key, hex());
      generatedSecrets.push(entry.key);
      continue;
    }

    // Non-secret with existing value: prompt with existing as default.
    // Operator presses enter to keep, types to change. The existing
    // value is visible in the prompt — fine for non-secrets, and the
    // audit affordance is the point.
    if (hasExisting) {
      if (opts.nonInteractive) {
        resolvedByKey.set(entry.key, existing);
        continue;
      }
      const answer = await text(entry.key, { default: existing });
      resolvedByKey.set(entry.key, answer);
      if (answer !== existing) prompted.push(entry.key);
      continue;
    }

    // No existing value. Use template default if it's a concrete value.
    if (entry.value && !isPlaceholder(entry.value)) {
      const answer = opts.nonInteractive
        ? entry.value
        : await text(entry.key, { default: entry.value });
      resolvedByKey.set(entry.key, answer);
      if (!opts.nonInteractive && answer !== entry.value) prompted.push(entry.key);
      continue;
    }

    // Placeholder or empty in template — must be filled in by operator.
    if (opts.nonInteractive) {
      process.stderr.write(`✗ ${entry.key} is required and --non-interactive was set. Aborting.\n`);
      process.exit(1);
    }
    const answer = await text(entry.key, {
      validate: (v) => (v.trim() ? null : "Required."),
    });
    resolvedByKey.set(entry.key, answer);
    prompted.push(entry.key);
  }

  // Merge resolved values back into the existing line structure.
  // Template-known keys that already exist are edited in place;
  // novel keys are appended. Every other line (comments, blanks,
  // non-template keys) is preserved verbatim.
  const outputLines: FileLine[] = [...existingLines];
  for (const [key, value] of resolvedByKey) {
    const idx = outputLines.findIndex((l) => l.kind === "value" && l.key === key);
    if (idx >= 0) {
      outputLines[idx] = { kind: "value", key, value };
    } else {
      outputLines.push({ kind: "value", key, value });
    }
  }

  const output = serializeFile(outputLines);

  if (outPath) {
    const resolvedOut = resolve(outPath);
    try {
      // 0o640 root:pipetree is the canonical service-secrets pattern
      // (mirrors /etc/shadow:root:shadow, /etc/ssl/private/*.key:
      // root:ssl-cert). The service uid reads via group membership;
      // systemd-invoked unit paths and the CLI wrapper's
      // skip-when-DATABASE_URL-set logic both work without
      // privilege-dropping gymnastics.
      writeFileSync(resolvedOut, output, { mode: 0o640 });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "EACCES" || code === "EPERM") {
        process.stderr.write(`✗ Permission denied writing to ${resolvedOut}. Run with sudo.\n`);
        process.exit(1);
      }
      throw err;
    }
    // chown root:pipetree if we're writing the canonical sysconfig
    // path AND the pipetree group exists (RPM host). Skipped silently
    // for custom --output paths or dev hosts where the group hasn't
    // been created.
    if (resolvedOut === RPM_SYSCONFIG_PATH) {
      const chown = spawnSync("chown", ["root:pipetree", resolvedOut]);
      if (chown.status !== 0) {
        process.stderr.write(
          `  Note: chown root:pipetree ${resolvedOut} failed — the service user won't be able to read this file via group membership. Fix: \`sudo chown root:pipetree ${resolvedOut}\`.\n`,
        );
      }
    }
    process.stderr.write(`✓ Wrote ${resolvedOut}\n`);
  } else {
    process.stdout.write(output);
  }

  if (generatedSecrets.length > 0) {
    process.stderr.write(`  Generated secrets: ${generatedSecrets.join(", ")}\n`);
  }
  if (preservedSecrets.length > 0) {
    process.stderr.write(
      `  Preserved secrets: ${preservedSecrets.join(", ")} (pass --rotate to regenerate)\n`,
    );
  }
  if (prompted.length > 0) {
    process.stderr.write(`  Changed: ${prompted.join(", ")}\n`);
  }

  // RPM invocation: offer to run migrate + seed + enable now. Require
  // BOTH isRpm (this process IS the RPM binary → systemd units are
  // installed and addressable as the canonical pipetree-*.service set)
  // AND outPath === canonical sysconfig path (operator didn't redirect
  // with --output to a test file). Non-interactive mode prints the
  // equivalent commands instead of prompting.
  if (isRpm && outPath === RPM_SYSCONFIG_PATH) {
    if (opts.nonInteractive) {
      printManualNext();
    } else {
      await offerAutoProgress(sysconfigExistedAtStart);
    }
  }
}

async function offerAutoProgress(sysconfigExistedAtStart: boolean): Promise<void> {
  const mainActive = await systemctlIsActive("pipetree.service");
  if (mainActive) {
    process.stderr.write(
      `\n✓ pipetree.service is already active. Restart to pick up env changes:\n` +
        `    sudo systemctl restart pipetree.service\n`,
    );
    return;
  }

  process.stderr.write("\n");
  const proceed = await confirm("Run migrations + seed + enable pipetree.service now?", true);
  if (!proceed) {
    printManualNext();
    return;
  }

  await systemctlRun("start", "pipetree-migrate.service");
  await systemctlRun("start", "pipetree-seed.service");
  await systemctlRun("enable", "--now", "pipetree.service");
  process.stderr.write(`\n✓ pipetree is up.\n`);

  // First install: sysconfig was absent at process start, so this
  // Node process's Prisma adapter holds an empty connection string
  // (see `run()` comment). Skip the DB query and unconditionally
  // offer — the DB can't have an admin yet.
  // Re-run: sysconfig was already present, Prisma was init'd against
  // the real operator env, the count query is reliable.
  const shouldOffer = sysconfigExistedAtStart ? await userTableEmpty() : true;
  if (shouldOffer) await offerAdminCreation();
}

function printManualNext(): void {
  process.stderr.write(
    `\nNext (run manually):\n` +
      `  sudo systemctl start pipetree-migrate.service\n` +
      `  sudo systemctl start pipetree-seed.service\n` +
      `  sudo systemctl enable --now pipetree.service\n` +
      `  sudo pipetree users:create --role admin   # initial admin if none exists\n`,
  );
}

async function userTableEmpty(): Promise<boolean> {
  try {
    const count = await prisma.user.count({ where: { role: UserRole.admin, active: true } });
    return count === 0;
  } catch {
    // DB unreachable on re-run path — skip the prompt rather than
    // pester the operator with a flow that requires DB connectivity
    // they don't currently have.
    return false;
  }
}

async function offerAdminCreation(): Promise<void> {
  process.stderr.write("\n");
  const proceed = await confirm("Create the initial admin user now?", true);
  if (!proceed) {
    process.stderr.write(`Skipped. Create later with: sudo pipetree users:create --role admin\n`);
    return;
  }
  // Spawn out to /usr/bin/pipetree rather than call createUser
  // in-process. The wrapper script re-sources /etc/sysconfig/pipetree
  // before exec'ing node, so the subprocess gets a fresh process.env
  // with the just-written DATABASE_URL. Calling createUser in-process
  // would reuse this Node process's Prisma adapter, which was init'd
  // when sysconfig didn't exist yet and has an empty connection
  // string cached (see the `sysconfigExistedAtStart` comment in
  // `run()` for the underlying mechanism).
  await new Promise<void>((res, rej) => {
    const proc = spawn("/usr/bin/pipetree", ["users:create", "--role", UserRole.admin], {
      stdio: "inherit",
    });
    proc.on("error", rej);
    proc.on("exit", (code) =>
      code === 0 ? res() : rej(new Error(`pipetree users:create exited with code ${code}`)),
    );
  });
}
