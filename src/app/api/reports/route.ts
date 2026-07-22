/**
 * Reporting API collector — `POST /api/reports`.
 *
 * Receives browser-generated reports delivered to the `default`
 * endpoint declared by the `Reporting-Endpoints` response header
 * (next.config.ts securityHeaders). The one report type we care
 * about is `crash`: Chromium sends it after a renderer dies — OOM,
 * unresponsive kill — which is precisely the upload failure mode no
 * JS-side telemetry can see (the page is dead before Sentry runs).
 * Complements the client-side upload black box
 * (src/lib/uploads/black-box.ts): the black box infers death from a
 * stale sentinel; this is the browser telling us outright, with the
 * reason.
 *
 * Public by design — the browser delivers reports out-of-band,
 * potentially after the session is gone, and never attaches custom
 * headers. No auth, no cookies required. Exempted in the authz
 * matrix's PUBLIC_ALLOWLIST. Not part of the operator-facing API
 * surface, so it carries no OpenAPI contract registration.
 *
 * Always responds 204: a non-2xx makes the browser re-queue and
 * retry the delivery, and there's nothing a retry would fix.
 */

import * as Sentry from "@sentry/nextjs";

/** Wire shape per W3C Reporting API. `body` is type-specific. */
interface BrowserReport {
  type?: string;
  age?: number;
  url?: string;
  user_agent?: string;
  body?: Record<string, unknown> | null;
}

/** Defensive cap — a delivery batch is normally a handful of reports. */
const MAX_REPORTS_PER_BATCH = 20;

export async function POST(request: Request): Promise<Response> {
  let reports: BrowserReport[];
  try {
    const parsed: unknown = await request.json();
    reports = Array.isArray(parsed) ? (parsed as BrowserReport[]) : [];
  } catch {
    return new Response(null, { status: 204 });
  }

  for (const report of reports.slice(0, MAX_REPORTS_PER_BATCH)) {
    if (report.type !== "crash") continue;
    const reason = typeof report.body?.reason === "string" ? report.body.reason : "unknown";
    Sentry.captureMessage("browser.crash-report", {
      level: "error",
      tags: {
        area: "reports.crash",
        // "oom" / "unresponsive" — the browser's own verdict on why
        // the renderer died. The facet the upload-crash hunt pivots on.
        crashReason: reason,
      },
      extra: {
        url: report.url ?? null,
        userAgent: report.user_agent ?? null,
        // Milliseconds between report generation and delivery (per the
        // W3C Reporting API `age` member); reports are delivered
        // lazily, often on the next launch.
        ageMs: report.age ?? null,
        body: report.body ?? null,
      },
    });
  }

  return new Response(null, { status: 204 });
}
