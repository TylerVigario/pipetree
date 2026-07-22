/**
 * Sentry init for the Node.js server runtime. Loaded by
 * `src/instrumentation.ts` when `NEXT_RUNTIME === "nodejs"`.
 *
 * Server-side captures:
 *  - Unhandled errors in API routes / server actions / server
 *    components (via `onRequestError` in instrumentation.ts).
 *  - HTTP request traces with timing.
 *  - Local variable values attached to server stack frames
 *    (`includeLocalVariables: true`) — invaluable for "why did
 *    this if branch take that path" investigations.
 */

import * as Sentry from "@sentry/nextjs";
import { SERVER_SENTRY_DSN, SENTRY_ENABLED, SENTRY_RELEASE } from "@/lib/sentry-config";

if (SENTRY_ENABLED && SERVER_SENTRY_DSN) {
  Sentry.init({
    dsn: SERVER_SENTRY_DSN,
    // Same string the build plugin registers in next.config.ts.
    // Matched values are how events tie to source maps and
    // release-context features in the dashboard.
    release: SENTRY_RELEASE,
    sendDefaultPii: true,

    // Upload lifecycle routes trace at 100% — the span waterfall is
    // the "step-through debugger for async flows" view of an upload
    // (init → chunk PUTs → complete, with DB/fs spans inside). They're
    // low-volume (a field day is dozens of uploads, not thousands) and
    // currently under active investigation. Everything else
    // keeps the gentle default: traces add payload + quota cost.
    tracesSampler: ({ name }) =>
      typeof name === "string" && name.includes("/api/attachments")
        ? 1.0
        : process.env.NODE_ENV === "development"
          ? 1.0
          : 0.1,
    includeLocalVariables: true,

    // Same-origin only — we don't proxy out to other services.
    // Made explicit so distributed-trace coverage is documented.
    tracePropagationTargets: [/^\//],

    // Server-side noise filter. Lighter than the client because
    // there's no browser-extension class of garbage here, but a
    // few transient infrastructure errors are worth dropping.
    ignoreErrors: [
      // better-auth fetch path on logout/expired session — sometimes
      // surfaces as a 401 wrapped in a thrown Error; already handled
      // by the auth flow, no action needed.
      "Unauthorized",
    ],
  });
}
