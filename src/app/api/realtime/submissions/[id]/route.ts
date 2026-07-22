/**
 * Server-Sent Events stream for the submission editor's change-stream
 * notifications. Server holds a `text/event-stream` response open and
 * pushes `{ kind: "delta" }` events on every mutation that touches the
 * submission's tree. The events carry no payload; the client fetches
 * /changes?since=<lastSince> for the authoritative data. SSE is the
 * only realtime transport — there is no WebSocket alternative.
 *
 * Why SSE over WebSocket: the broadcast is unidirectional (server →
 * client); EventSource handles reconnect natively across PWA
 * backgrounding + cellular ↔ Wi-Fi transitions; HTTP/2 streams cost
 * less battery than a long-lived WS frame loop; reverse proxies need
 * no `Upgrade` rewrite. Bidirectional WS surface was speculative
 * future capacity and didn't pay rent. See docs/platform/realtime.md.
 *
 * Auth: session-only. `getApiContext` resolves the session, an
 * explicit `ctx.source === "session"` check rejects bearer tokens up
 * front (the realtime channel isn't on the service-token surface
 * today; see docs/platform/service-tokens.md), and `canAccessSubmission`
 * authorises (owner, registered collaborator, or PM+). Bound to the
 * Next runtime — standard route-handler authentication, no custom
 * upgrade path.
 *
 * Heartbeat: server writes a `:ping` comment line every 30s to keep
 * intermediaries from idle-closing the connection. EventSource ignores
 * comments; the browser detects dead conns and auto-reconnects via the
 * standard EventSource lifecycle.
 *
 * Specs:
 *   - docs/platform/realtime.md (transport + wire protocol)
 *   - docs/architecture/submission-editor-state.md § "Transport"
 */

import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { canAccessSubmission } from "@/lib/auth/guards";
import { forbidden, notFound } from "@/lib/api-error";
import { parseId } from "@/lib/validation";
import { subscribe, type Connection, type ChannelKey } from "@/lib/realtime/registry";

const HEARTBEAT_INTERVAL_MS = 30_000;

export const dynamic = "force-dynamic";

export const GET = withApiContext<{ id: string }>(
  policies.session,
  async ({ request, ctx, params }) => {
    const submissionId = parseId(params.id);
    if (!submissionId) return notFound("Submission");

    const submission = await prisma.submission.findUnique({
      where: { id: submissionId },
      select: { userId: true, collaborators: { select: { userId: true } } },
    });
    if (!submission) return notFound("Submission");
    if (!canAccessSubmission(ctx, submission)) return forbidden();

    const channel: ChannelKey = `submission:${submissionId}`;
    const encoder = new TextEncoder();

    let heartbeat: ReturnType<typeof setInterval> | null = null;
    const closeListeners: Array<() => void> = [];

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        // Adapt the SSE controller to the registry's `Connection`
        // interface. `send` formats the payload as a single SSE
        // `data:` frame; `on("close", …)` lets the registry's
        // unsubscribe path run when the request aborts.
        const conn: Connection = {
          send(payload: string) {
            try {
              controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
            } catch {
              // Stream may already be closed by the runtime (aborted
              // request, client navigation). The close listeners will
              // unsubscribe via the registry's close handler.
            }
          },
          on(_event, listener) {
            closeListeners.push(listener);
          },
        };

        subscribe(channel, conn);

        // Opening comment — establishes the stream framing for proxies
        // that buffer the first bytes before they recognise SSE.
        controller.enqueue(encoder.encode(`:open\n\n`));

        heartbeat = setInterval(() => {
          try {
            controller.enqueue(encoder.encode(`:ping\n\n`));
          } catch {
            // Same rationale as `send` — close listeners handle cleanup.
          }
        }, HEARTBEAT_INTERVAL_MS);
        heartbeat.unref?.();

        const abort = () => {
          if (heartbeat) {
            clearInterval(heartbeat);
            heartbeat = null;
          }
          for (const listener of closeListeners.splice(0)) listener();
          try {
            controller.close();
          } catch {
            // Already closed.
          }
        };

        // The Next runtime aborts the request's signal when the client
        // disconnects. Without this, the registry would hold a dead
        // `Connection` forever.
        request.signal.addEventListener("abort", abort);
      },
      cancel() {
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        for (const listener of closeListeners.splice(0)) listener();
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store, no-transform",
        Connection: "keep-alive",
        // Hint to Apache mod_proxy + nginx that this response must not
        // be buffered. mod_proxy_http honors chunked transfer-encoding
        // natively; this header is the belt-and-suspenders signal that
        // also defuses nginx's default `proxy_buffering on` if the
        // operator fronts pipetree with nginx instead of Apache.
        "X-Accel-Buffering": "no",
      },
    });
  },
);
