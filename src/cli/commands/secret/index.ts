import { randomBytes } from "node:crypto";
import type { Command } from "commander";

/**
 * One-off hex secret generator. Separate from `pipetree setup` so
 * operators can rotate an individual secret (e.g. BETTER_AUTH_SECRET)
 * without re-running full setup. `pipetree setup --rotate` regenerates
 * EVERY secret at once; this command produces a single hex string the
 * operator can place wherever they need it.
 *
 * Example:
 *     NEW=$(pipetree secret)
 *     sudo sed -i "s|^BETTER_AUTH_SECRET=.*|BETTER_AUTH_SECRET=$NEW|" \
 *         /etc/sysconfig/pipetree
 *     sudo systemctl restart pipetree
 */
export function register(program: Command): void {
  program
    .command("secret")
    .description("Generate a random hex string suitable for a secret / pepper")
    .option("--bytes <n>", "number of random bytes (default: 32)", "32")
    .action((opts: { bytes: string }) => {
      const n = Number.parseInt(opts.bytes, 10);
      if (!Number.isInteger(n) || n <= 0 || n > 1024) {
        process.stderr.write(`✗ --bytes must be a positive integer ≤ 1024\n`);
        process.exit(1);
      }
      process.stdout.write(randomBytes(n).toString("hex") + "\n");
    });
}
