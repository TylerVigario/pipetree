/**
 * Password helpers for the credential auth flow. Single source of truth
 * for validation, hashing, and verification — imported by better-auth's
 * custom `password` config, the seed, and the admin/profile API routes.
 *
 * Hashing uses argon2id via @node-rs/argon2 with a server-side pepper
 * fed through argon2's native `secret` option (NOT string concatenation).
 * The pepper is an input to the argon2 computation but is never stored
 * in the output hash string, so a DB dump without the application env
 * yields hashes that cannot be offline-cracked.
 *
 * Specs:
 *   - docs/platform/auth.md § "Password policy" (length + composition
 *     rules enforced by `validatePassword`)
 *   - docs/platform/auth.md § "Password reset" (dual-pepper rotation
 *     model — `AUTH_PASSWORD_PEPPER` + `AUTH_PASSWORD_PEPPER_PREVIOUS`)
 */

import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";

const PEPPER = Buffer.from(process.env.AUTH_PASSWORD_PEPPER ?? "", "utf8");

function pepperOrThrow(): Buffer {
  if (PEPPER.length === 0) {
    throw new Error(
      "AUTH_PASSWORD_PEPPER env var is required for password hashing. See .env.example.",
    );
  }
  return PEPPER;
}

export interface PasswordValidationResult {
  valid: boolean;
  error?: string;
}

/**
 * Validate password policy at set-time (user creation, password change).
 * Never called on login — the hash is the source of truth for stored
 * passwords, and re-validating them on every login would lock users out
 * when the policy tightens.
 *
 * Policy per docs/platform/auth.md: 12+ characters with uppercase,
 * lowercase, number, and special character.
 */
export function validatePassword(password: string): PasswordValidationResult {
  if (password.length < 12) {
    return { valid: false, error: "Password must be at least 12 characters" };
  }

  if (!/[A-Z]/.test(password)) {
    return { valid: false, error: "Password must contain at least one uppercase letter" };
  }

  if (!/[a-z]/.test(password)) {
    return { valid: false, error: "Password must contain at least one lowercase letter" };
  }

  if (!/[0-9]/.test(password)) {
    return { valid: false, error: "Password must contain at least one number" };
  }

  if (!/[!@#$%^&*()_+\-=\[\]{}|;:,.<>?]/.test(password)) {
    return {
      valid: false,
      error: "Password must contain at least one special character (!@#$%^&* etc.)",
    };
  }

  return { valid: true };
}

/**
 * Hash a plaintext password for storage in the Account.password column.
 * Uses argon2id with the default cost parameters from @node-rs/argon2
 * (memoryCost 4096 KiB, timeCost 3, parallelism 1) plus the server-side
 * pepper. Call sites should have already passed the password through
 * validatePassword before hashing.
 */
export async function hashPassword(password: string): Promise<string> {
  return argonHash(password, { secret: pepperOrThrow() });
}

/**
 * Verify a plaintext password against a stored argon2id hash. Returns
 * true on match, false otherwise. The pepper must match the one used
 * at hash time or verification always fails.
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return argonVerify(hash, password, { secret: pepperOrThrow() });
}
