import type { NextConfig } from "next";
import { readFileSync } from "fs";
import { withSentryConfig } from "@sentry/nextjs";

const { version } = JSON.parse(readFileSync("./package.json", "utf-8")) as { version: string };

// Sentry release identifier. The `service-name@version` shape is
// Sentry's recommended convention (vs bare version strings or
// commit SHAs) — keeps releases unique across projects sharing
// the same Sentry org and is human-readable in the dashboard.
// Set in next.config's `env` block below so the same value is
// available to both server and client (inlined into the client
// bundle at build time, available via process.env on the server)
// and matches what `withSentryConfig` registers for source-map
// upload — same string everywhere or events don't tie to maps.
const sentryRelease = `pipetree@${version}`;

// `'unsafe-eval'` is required by React's dev runtime for reconstructing
// server-side error stacks in the browser (per Next.js content-security-
// policy docs); it's NOT required in production — neither React nor Next
// use eval in prod by default. Gating the directive on NODE_ENV closes
// the eval-injection attack surface for prod traffic without breaking
// `next dev`. `next build` and `next dev` both set NODE_ENV themselves
// before loading this config, so the right value is captured at config
// load time.
const isDev = process.env.NODE_ENV === "development";

const securityHeaders = [
  // Prevent clickjacking
  { key: "X-Frame-Options", value: "DENY" },
  // Prevent MIME type sniffing
  { key: "X-Content-Type-Options", value: "nosniff" },
  // XSS protection (legacy browsers)
  { key: "X-XSS-Protection", value: "1; mode=block" },
  // Referrer policy
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // HSTS - enforce HTTPS for 1 year
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  // Permissions policy - disable unnecessary browser features
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(self), interest-cohort=()",
  },
  // Reporting API endpoint. Chromium delivers `crash` reports (OOM,
  // unresponsive-kill — the renderer deaths no JS telemetry can see)
  // to the endpoint named `default`. Collector at /api/reports
  // forwards them to Sentry. Relative URL is per-spec: the member
  // value is parsed against the response's URL (W3C Reporting API
  // § process header). Safari doesn't implement Reporting-Endpoints;
  // the upload black box (black-box.ts) covers that side.
  { key: "Reporting-Endpoints", value: 'default="/api/reports"' },
  // Content Security Policy
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      // 'unsafe-inline' stays because Next emits inline hydration
      // markers + chunk-bootstrap scripts; dropping it requires the
      // proxy.ts nonce middleware, which in turn disables static
      // rendering / ISR / CDN caching / PPR. Not worth the trade for
      // pipetree's threat model. 'unsafe-eval' is dev-only (see
      // comment on `isDev` above) — closes eval-injection attack
      // surface for prod traffic. Google Maps scripts come from
      // maps.googleapis.com + maps.gstatic.com (Maps JS API loader).
      `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} https://maps.googleapis.com https://maps.gstatic.com`,
      "worker-src 'self' blob:", // Service worker + pdf.js worker (blob: for runtime workers)
      // 'unsafe-inline' on style-src for the FOUC-prevention inline
      // <style> Next emits + Tailwind's runtime-injected styles.
      // Same trade as script-src — nonce-based hardening here would
      // also force dynamic rendering. Maps JS pulls Google Sans /
      // Roboto from fonts.googleapis.com.
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      // Satellite/hybrid tiles ship from khms0–3.googleapis.com (Keyhole
      // tile servers), not maps.googleapis.com — wildcard the apex so
      // tile subdomains aren't blocked or the map renders "Sorry we have
      // no imagery here." Same idea on connect-src for any XHR Maps JS
      // makes against tile-config endpoints.
      "img-src 'self' data: blob: https://*.googleapis.com https://*.gstatic.com https://*.ggpht.com",
      // `data:` needed for Eruda's embedded woff icon font (base64 in
      // its CSS). Narrow attack vector — a `data:` font injection
      // already requires an XSS foothold — and standard practice for
      // Next apps that ship icon fonts.
      "font-src 'self' data: https://fonts.gstatic.com",
      // Realtime is SSE — same-origin HTTP, covered by `'self'`. No
      // `wss:` or `ws:` scheme allowance needed. See
      // docs/platform/realtime.md "CSP".
      "connect-src 'self' https://*.googleapis.com https://*.gstatic.com",
      "frame-ancestors 'none'",
      "form-action 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      // Force HTTP→HTTPS upgrade for any embedded resource refs the
      // app emits (defends against mixed-content downgrade if a stray
      // http:// URL slips into source or user-generated content).
      "upgrade-insecure-requests",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  // SENTRY_DSN rides the same inline mechanism as SENTRY_RELEASE:
  // Next replaces `process.env.SENTRY_DSN` with the build-time
  // value in the client + server bundles. Unset → empty → every
  // Sentry.init site no-ops (see src/lib/sentry-config.ts).
  env: {
    APP_VERSION: version,
    SENTRY_RELEASE: sentryRelease,
    SENTRY_DSN: process.env.SENTRY_DSN ?? "",
  },

  // Native + WASM packages can't be webpacked — declaring them external
  // keeps Next from trying to bundle them. They're imported server-side
  // by app code and resolve at runtime against the artifact's full
  // node_modules/.
  //
  // exifr is here for a different reason: it's a client-only library
  // pulled into SSR via the client-component import graph. Its module
  // probes Node built-ins via dynamic require(varname); Turbopack's
  // require shim makes those throw and exifr console.warns
  // "Couldn't load fs/zlib" on every server render. Marking it external
  // hands resolution to Node at runtime, where the requires succeed.
  //
  // The OpenTelemetry instrumentation chain (require-in-the-middle,
  // import-in-the-middle, @opentelemetry/instrumentation) sidesteps a
  // Turbopack bug: the bundler emits `require("<pkg>-<contenthash>")`
  // for externals, and the hashed name doesn't resolve at runtime —
  // crashes the instrumentation-hook load path on server boot.
  // Excluding these from bundling means no synthetic name is generated
  // and the OpenTelemetry/Sentry monkey-patch path stays loadable.
  // Tracked upstream as vercel/next.js issue 87737. Sentry's own
  // Next.js troubleshooting page recommends this externalization.
  serverExternalPackages: [
    "sharp",
    "@prisma/client",
    "@prisma/adapter-pg",
    "libheif-js",
    "exifr",
    "require-in-the-middle",
    "import-in-the-middle",
    "@opentelemetry/instrumentation",
  ],

  experimental: {
    // Default is 10MB — raise to 100MB to match MAX_TOTAL_SIZE for multi-photo uploads
    proxyClientMaxBodySize: "100mb",
  },
  headers() {
    return [
      {
        // Apply security headers to all routes
        source: "/:path*",
        headers: securityHeaders,
      },
      {
        // Service worker: prevent caching to ensure updates
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          {
            // Service-worker CSP. The SW intercepts the page's fetches
            // and re-issues them from its own context, so its
            // `connect-src` must permit every external origin the page
            // is allowed to fetch from — otherwise SW-proxied requests
            // (Google Maps script, font files, tile config) get
            // self-blocked even though the page CSP allows them.
            // `script-src` stays tight: the SW doesn't load external
            // scripts, it just proxies fetches.
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              "script-src 'self'",
              "connect-src 'self' https://*.googleapis.com https://*.gstatic.com",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  // Org + project are non-sensitive identifiers sourced from
  // build-time env (plain CI variables — see sentry-config.ts for
  // the model). `|| undefined` so an unset/empty value makes the
  // plugin warn-and-skip upload instead of erroring on an empty
  // slug. Auth token IS a real credential (write access to
  // sourcemap upload), so it stays a CI secret consumed only here
  // at build time — never ships.
  org: process.env.SENTRY_ORG || undefined,
  project: process.env.SENTRY_PROJECT || undefined,
  authToken: process.env.SENTRY_AUTH_TOKEN,

  // Upload a wider net of client source files so production stack
  // traces resolve back to readable TS — non-negotiable for prod
  // debug ergonomics.
  widenClientFileUpload: true,

  sourcemaps: {
    // Delete every .map file from .next/ after the Sentry plugin
    // has uploaded it. Maps live on Sentry's servers for
    // symbolication; the duplicate copies in .next/server/ +
    // .next/static/ otherwise add ~30 MB of dead weight to the RPM
    // and leak readable source to anyone who can read the app
    // tree on prod.
    //
    // Why this explicit pattern instead of `deleteSourcemapsAfter
    // Upload: true`: the plugin's built-in delete-after-upload
    // defaults to skipping server builds (webpack-nodejs /
    // webpack-edge) because Vercel's serverless runtime needed
    // them at request time (getsentry/sentry-javascript#13099).
    // We're on systemd + RPM — Next runs as a long-lived node
    // process, never re-reads .map files after build. The Vercel
    // guard doesn't apply, so we override with an explicit glob
    // that covers both server and client maps.
    filesToDeleteAfterUpload: ["./.next/**/*.map"],
  },

  // Same-origin tunnel for events. Two reasons:
  //   1. Bypasses ad-blockers that block requests to *.sentry.io.
  //   2. Our CSP `connect-src 'self' https://*.googleapis.com
  //      https://*.gstatic.com` doesn't allow sentry.io directly,
  //      and the SW's `connect-src` is even tighter — adding
  //      sentry.io to both would broaden the policy more than the
  //      tunnel does. The tunnel keeps event traffic on the same
  //      origin so neither CSP needs to know about Sentry.
  tunnelRoute: "/monitoring",

  // Release tracking. The plugin will:
  //   1. Create the release in Sentry (`name`)
  //   2. Associate this build's commits via auto-detection (git
  //      log walks back from HEAD to the previous release tag).
  //      `ignoreMissing` keeps a build green when Sentry's GitHub
  //      integration isn't configured yet — auto-commit-association
  //      requires the org-level GitHub link.
  //   3. Mark the release as deployed to "production".
  //   4. Finalize (default `true`) — caps off the release window.
  // SDK init in instrumentation-client.ts + sentry.server.config.ts
  // tags events with the SAME `name` via process.env.SENTRY_RELEASE
  // so events tie back to the release the plugin registered, which
  // is what makes source-map resolution work.
  release: {
    name: sentryRelease,
    setCommits: { auto: true, ignoreMissing: true },
    // Only mark a deploy when running in CI. Plain `next build`
    // locally also has NODE_ENV=production (Next sets it itself),
    // and we don't want a developer's local validation build to
    // register a phantom production deploy event in Sentry.
    ...(process.env.CI ? { deploy: { env: "production" } } : {}),
  },

  // Suppress the wall of build-output unless we're in CI. Local
  // builds stay quiet; CI gets the full source-map upload log.
  silent: !process.env.CI,
});
