#!/usr/bin/env node
import "dotenv/config";
import * as Sentry from "@sentry/node";
import { SERVER_SENTRY_DSN, SENTRY_ENABLED, SENTRY_RELEASE } from "@/lib/sentry-config";
import { createProgram } from "./program";

// Sentry init for the CLI runtime. The Next runtime's
// instrumentation.ts only fires when next-server boots — systemd
// units invoking `pipetree notifications:dispatch` (and the rest of
// the scheduled subcommands), plus the standalone `seed.js` step in
// preStartCommands, run outside that path entirely. Without this,
// CLI errors land in the journal but never reach Sentry, so
// timer-fired failures are invisible.
//
// Using @sentry/node directly (vs the @sentry/nextjs re-export)
// to avoid loading any Next-specific code paths in a CLI context.
// Same DSN + release as the Next-runtime init sites — events from
// CLI invocations tie to the same release as Next-runtime events
// from the same prod box.
if (SENTRY_ENABLED && SERVER_SENTRY_DSN) {
  Sentry.init({
    dsn: SERVER_SENTRY_DSN,
    release: SENTRY_RELEASE,
    sendDefaultPii: true,
    // Lower than the Next runtime — the CLI fires far fewer
    // operations (timer ticks vs every API request), so lopsided
    // sample rates skew transaction volume.
    tracesSampleRate: 0.1,
  });
}

// Build-time smoke test — see prisma/seed/index.ts for the full
// rationale. Exits before Commander runs so this never lands in
// help text. Caught here (vs registered as a Commander option) so
// the bundle's hot path stays untouched.
if (process.argv.includes("--check")) {
  console.log("pipetree bundle: imports + init OK");
  process.exit(0);
}

// Top-level wrap so action-handler errors render as a single
// "error: <message>" line instead of a raw Node stack trace.
// Commander handles its own errors (--help, unknown subcommand)
// internally and exits without throwing — those bypass this catch.
try {
  await createProgram().parseAsync();
} catch (err) {
  // Capture before re-throwing so timer-fired CLI errors land in
  // Sentry. `flush(2000)` waits up to 2s for the envelope to
  // upload — without it the process exits before the network
  // request completes and the event is lost. The flush is a
  // best-effort wait, not a hard guarantee.
  if (SENTRY_ENABLED && SERVER_SENTRY_DSN) {
    Sentry.captureException(err);
    await Sentry.flush(2000);
  }
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`error: ${message}\n`);
  process.exit(1);
}
