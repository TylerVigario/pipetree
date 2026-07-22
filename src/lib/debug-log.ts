/**
 * No-op unless the Eruda debug flag is set (see
 * src/components/debug-console.tsx). When active, forwards to
 * console.log with a tag so entries are grep-able in the Eruda
 * Console panel. The flag check is cheap — a single localStorage
 * read per call — but still gated behind the "has localStorage"
 * guard so SSR doesn't blow up.
 *
 * Intended for high-value decision points in flows that only
 * reproduce on a mobile device we can't attach to a debugger:
 * photo capture, geolocation, orientation, iOS permission gates.
 * Not for general-purpose logging — leaving these in shipped code
 * is intentional so we can ask an operator to flip the flag and
 * collect evidence without a new release.
 */

const FLAG_KEY = "debug:eruda";

function isActive(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(FLAG_KEY) !== null;
  } catch {
    return false;
  }
}

export function debugLog(tag: string, ...args: unknown[]): void {
  if (!isActive()) return;
  console.log(`[${tag}]`, ...args);
}
