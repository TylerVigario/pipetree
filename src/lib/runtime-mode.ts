/**
 * Detect whether the running process is the RPM-installed binary /
 * RPM-deployed Next.js build (rooted under `/usr/share/pipetree/`)
 * or a dev source-tree invocation (`tsx`, `npm run dev`).
 *
 * Lives in `src/lib/` (not `src/cli/`) because the helper is
 * mode-detection — not CLI-specific — and any lib-side caller can
 * import it without inverting the dependency direction. Today the
 * CLI is the only consumer (via `src/cli/shared/runtime-mode.ts`,
 * which re-exports the pure helpers and adds the CLI-only
 * `requireRpmInvocation` side-effect helper on top).
 *
 * The signal is the loading module's own path via `import.meta.url`.
 * The RPM bundle lives at `/usr/share/pipetree/` per
 * `packaging/pipetree.spec`; both the Next.js server modules and the
 * bundled CLI live under that prefix in the RPM case, and under the
 * developer's checkout otherwise.
 *
 * This is intentionally NOT "is the RPM installed on this host"
 * (`existsSync("/usr/lib/pipetree/default.env")`) — that check
 * conflates two different questions and breaks the dev-on-prod-host
 * workflow that meekserver supports: the dev checkout's CLI / dev
 * server run on a host where the RPM also exists would otherwise
 * detect the RPM and operate on prod state.
 *
 * The narrow prefix (`/usr/share/pipetree/` rather than `/usr/`) is
 * tied to the spec: a hand-rolled deployment under a different
 * prefix is a different deployment, and shouldn't be treated as the
 * canonical RPM install.
 */

const RPM_BUNDLE_PREFIX = "file:///usr/share/pipetree/";

/**
 * Pure-function form of the discriminator — takes a module URL and
 * returns true when it's rooted at the RPM bundle prefix. Exported so
 * unit tests can exercise the classifier without mocking the intrinsic
 * `import.meta.url`. Callers should prefer `isRpmInvocation()`.
 */
export function isRpmInvocationUrl(url: string): boolean {
  return url.startsWith(RPM_BUNDLE_PREFIX);
}

export function isRpmInvocation(): boolean {
  return isRpmInvocationUrl(import.meta.url);
}
