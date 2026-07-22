/**
 * Custom server entrypoint. Serves BOTH dev and prod from one file
 * — `npm run dev` invokes this via tsx with NODE_ENV=development +
 * DEV_SW=1, and `npm start` invokes the esbuild-compiled server.js
 * (built by scripts/build-server.ts) with NODE_ENV=production.
 * `npm run dev:fast` is the escape hatch — Next's built-in
 * `next dev` (Turbopack, no SW) for iteration speed when the
 * service worker isn't being exercised.
 *
 * One reason this exists instead of `next start` / `next dev`:
 *
 *   Graceful SIGTERM/SIGINT — drains in-flight HTTP requests
 *   (including long-lived SSE streams under `/api/realtime/`),
 *   disconnects Prisma, flushes Sentry, exits 0. systemd's
 *   `systemctl stop` gets a clean exit code so
 *   `OnFailure=systemd-failure-notify` stays diagnostic-only.
 *   `next start`'s default SIGTERM behavior is a hard kill that
 *   leaves in-flight responses half-written. See
 *   docs/deployment.md "Shutdown contract".
 *
 * Realtime transport is SSE — plain HTTP route handler at
 * `src/app/api/realtime/submissions/[id]/route.ts`, no HTTP upgrade,
 * no out-of-band server hook. See docs/platform/realtime.md.
 *
 * Uses the documented Next custom-server API:
 * `next({...}) + app.prepare() + http.createServer(handle)`. Works
 * because the build-on-prod model ships full production deps —
 * `loadConfig`'s dynamic require of `next/dist/compiled/webpack/*`
 * resolves cleanly. Under the prior `output: "standalone"` model
 * the standalone tracer stripped the webpack tree, which is why
 * v2.81.0's earlier attempt at this pattern blew up at boot.
 *
 * The `dev` flag below is gated on NODE_ENV — `false` in prod,
 * `true` under `npm run dev`. The dev path uses webpack HMR rather
 * than Turbopack (custom servers can't host Turbopack); slower
 * rebuilds in exchange for prod-parity coverage of SW behavior.
 */

import next from "next";
import http, { type Server } from "node:http";
// Default import (not `import *`) because server.ts runs under tsx
// (npm run dev) and Node's native ESM loader. Node ESM only exposes
// statically-detectable named exports for CJS modules, so `import *`
// would give an empty-ish namespace — `Sentry.setUser`,
// `Sentry.withIsolationScope`, etc. would all be undefined. The
// default import maps to the whole `module.exports`, which works in
// both tsx and the esbuild-bundled prod server. The rest of the
// codebase uses `import *` because it goes through webpack/Turbopack,
// which enumerates CJS exports.
import Sentry from "@sentry/nextjs";
import prisma from "@/lib/db";

// --check escape hatch: exits before app.prepare() so the build
// smoke can validate module-level imports without booting Next.
// scripts/postbuild.ts calls a real boot; build-server.ts calls
// --check during the build to catch ERR_MODULE_NOT_FOUND early.
if (process.argv.includes("--check")) {
  process.exit(0);
}

const DRAIN_TIMEOUT_MS = 30_000;
const SENTRY_FLUSH_TIMEOUT_MS = 2_000;

// 127.0.0.1 default is safe-by-default — a deploy that comes up
// without an explicit HOSTNAME override is reachable only through
// the local reverse proxy, never the LAN/WAN. Production exposes
// by setting HOSTNAME=0.0.0.0 in its env file.
const port = parseInt(process.env.PORT ?? "", 10) || 3000;
const hostname = process.env.HOSTNAME ?? "127.0.0.1";

const log = (msg: string): void => {
  console.error(`[shutdown] ${msg}`);
};

// ============================================================
// Bootstrap
// ============================================================

const dev = process.env.NODE_ENV !== "production";
const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
await app.prepare();
// Next owns HTTP upgrades for HMR (`/_next/webpack-hmr` in dev,
// React Fast Refresh signals, etc.). We don't own any upgrade
// channel of our own anymore — SSE rides the regular HTTP path —
// so all upgrades delegate straight to Next. `getUpgradeHandler`
// requires `prepare()` to have completed, so resolve it after the
// await.
const nextUpgradeHandler = app.getUpgradeHandler();

const httpServer: Server = http.createServer((req, res) => {
  void handle(req, res);
});

httpServer.on("upgrade", (req, socket, head) => {
  nextUpgradeHandler(req, socket, head).catch((err) => {
    console.error(
      `[upgrade] next handler error: ${err instanceof Error ? err.message : String(err)}`,
    );
    try {
      socket.destroy();
    } catch {
      // socket may already be destroyed
    }
  });
});

httpServer.on("error", (err) => {
  console.error("[server] error:", err);
  process.exit(1);
});

let shuttingDown = false;

// ============================================================
// Shutdown
// ============================================================

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  if (shuttingDown) {
    log(`${signal} arrived during shutdown; ignoring`);
    return;
  }
  shuttingDown = true;
  log(`${signal} received: drain → prisma → sentry → exit`);

  if (httpServer.listening) {
    httpServer.closeIdleConnections();
    log("closed idle keep-alive connections");

    await new Promise<void>((resolve) => {
      const cap = setTimeout(() => {
        // SSE streams are long-lived in-flight requests; they
        // never resolve on their own. The cap is what tears them
        // down so the process can exit. Clients see the connection
        // drop and EventSource reconnects against the new server
        // once it's listening again.
        log(`drain hit ${DRAIN_TIMEOUT_MS / 1000}s cap; force-closing in-flight connections`);
        httpServer.closeAllConnections();
        resolve();
      }, DRAIN_TIMEOUT_MS);
      cap.unref();

      httpServer.close((err) => {
        clearTimeout(cap);
        if (err) log(`server.close error: ${err.message}`);
        else log("in-flight requests drained");
        resolve();
      });
    });
  } else {
    log("http server not listening; skip drain");
  }

  try {
    await prisma.$disconnect();
    log("prisma disconnected");
  } catch (err) {
    log(`prisma.$disconnect error: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    await Sentry.close(SENTRY_FLUSH_TIMEOUT_MS);
    log("sentry flushed");
  } catch (err) {
    log(`Sentry.close error: ${err instanceof Error ? err.message : String(err)}`);
  }

  log("exit 0");
  process.exit(0);
}

process.on("SIGTERM", () => {
  shutdown("SIGTERM").catch((err) => {
    console.error("[shutdown] uncaught", err);
  });
});
process.on("SIGINT", () => {
  shutdown("SIGINT").catch((err) => {
    console.error("[shutdown] uncaught", err);
  });
});

// ============================================================
// Listen
// ============================================================

httpServer.listen(port, hostname, () => {
  console.log(`> Ready on http://${hostname}:${port}`);
});
