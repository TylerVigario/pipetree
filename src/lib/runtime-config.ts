/**
 * Runtime config validation.
 *
 * Called once at server startup via `src/instrumentation.ts`. Throws
 * if any required env var is missing or malformed — failing the
 * server before it serves a single request.
 *
 * Why not validate at module load? `next build` loads every API
 * route module to collect page data; an import-time throw would
 * force CI to provide runtime values that have no build-time use.
 * Instrumentation runs at server startup but NOT during build, so
 * the build is config-free and runtime stays fail-fast.
 *
 * Single source for the required-var names: `./required-env.json`.
 * The RPM ships `packaging/default.env` as the canonical defaults
 * file at `/usr/lib/pipetree/default.env`; that file lists
 * every required var (with empty values for the secret ones) so the
 * deploy-time env contract stays aligned with what this module
 * enforces. Adding a required var = add to the JSON, add a format
 * validator below, AND add a line to `packaging/default.env`.
 */

import path from "node:path";
import REQUIRED_ENV from "./required-env.json";
import { isValidTimeZone } from "./timezone";

// Per-deployment branding lives in the typed Settings row, not env.
// Consumers read via src/lib/brand.ts's getBrand() / readBrand().
// See docs/platform/branding.md for why env-driven branding doesn't
// fit Next.js's build-time prerender model.

/** Per-var format validation. Presence is checked uniformly via the
 *  REQUIRED_ENV list; format rules per var live here. A name in
 *  REQUIRED_ENV without a matching entry here = presence-only check. */
const FORMAT_CHECKS: Record<string, (v: string) => void> = {
  DATABASE_URL: validateDatabaseUrl,
  STORAGE_PATH: validateStoragePath,
  BETTER_AUTH_SECRET: validateBetterAuthSecret,
  BETTER_AUTH_URL: validateBetterAuthUrl,
  AUTH_PASSWORD_PEPPER: validateAuthPasswordPepper,
};

export function validateRuntimeConfig(): void {
  const errors: string[] = [];
  for (const name of REQUIRED_ENV) {
    const v = process.env[name];
    if (!v) {
      errors.push(`${name} is not set.`);
      continue;
    }
    const check = FORMAT_CHECKS[name];
    if (check) {
      try {
        check(v);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }
  }

  // APP_TIMEZONE is optional (defaults to America/Los_Angeles), but if set it
  // must be a real IANA zone — otherwise every date would silently format in
  // the default and the operator's intent would be lost.
  const tz = process.env.APP_TIMEZONE?.trim();
  if (tz && !isValidTimeZone(tz)) {
    errors.push(
      `APP_TIMEZONE is not a valid IANA timezone (got "${tz}"), e.g. "America/New_York".`,
    );
  }
  if (errors.length > 0) {
    // Surface every misconfigured var at once instead of one-at-a-time
    // — saves the "fix one, restart, fix the next, restart" loop on a
    // fresh deploy.
    throw new Error(
      `Runtime config validation failed:\n  - ${errors.join("\n  - ")}\nSee .env.example.`,
    );
  }
}

function validateDatabaseUrl(v: string): void {
  if (!/^postgres(ql)?:\/\//.test(v)) {
    throw new Error(`DATABASE_URL must be a postgresql:// URL (got "${redact(v)}").`);
  }
}

function validateStoragePath(v: string): void {
  if (!path.isAbsolute(v)) {
    throw new Error(
      `STORAGE_PATH must be an absolute path (got "${v}"). Relative paths depend on the process cwd and break under systemd/PM2.`,
    );
  }
}

function validateBetterAuthSecret(v: string): void {
  if (v.length < 32) {
    throw new Error(
      `BETTER_AUTH_SECRET is too short (${v.length} chars). Generate one with \`pipetree secret\`.`,
    );
  }
}

function validateBetterAuthUrl(v: string): void {
  try {
    new URL(v);
  } catch {
    throw new Error(`BETTER_AUTH_URL is not a valid URL (got "${v}").`);
  }
}

function validateAuthPasswordPepper(v: string): void {
  if (v.length < 32) {
    throw new Error(
      `AUTH_PASSWORD_PEPPER is too short (${v.length} chars). Generate one with \`pipetree secret\`.`,
    );
  }
}

/** Mask credentials in connection-string-style values before surfacing in errors. */
function redact(value: string): string {
  return value.replace(/:\/\/([^:]+):([^@]+)@/, "://$1:***@");
}
