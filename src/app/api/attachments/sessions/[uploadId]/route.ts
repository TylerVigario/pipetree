import { NextResponse } from "next/server";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { forbidden, gone, notFound } from "@/lib/api-error";
import { respond } from "@/lib/api/respond";
import { uploadSessionStatusSchema } from "@/lib/schemas/upload-init";
import {
  isSessionExpired,
  loadSessionForCtx,
  tearDownSession,
  verifyScopeTargetAlive,
} from "@/lib/uploads/session";
import { maskToList } from "@/lib/uploads/received-mask";

export const GET = withApiContext<{ uploadId: string }>(
  policies.session,
  async ({ ctx, params }) => {
    const { uploadId } = params;
    const result = await loadSessionForCtx(ctx, uploadId);
    if (result.kind === "not_found") return notFound("Upload session");
    if (result.kind === "forbidden") return forbidden();

    const session = result.session;
    if (isSessionExpired(session)) {
      // 410 Gone, not 409: doProbe resets + re-inits on 410 (the session is
      // never coming back), whereas 409 now classifies transient → the client
      // would back off and retry forever against a dead session. Must match
      // the chunk PUT / complete routes' expired handling.
      return gone("Upload session expired");
    }

    // Scope-target liveness check on probe. The chunk PUT and /complete
    // routes already verify this before each write, but probe-time was
    // skipping it. The page-side reattach pre-flight uses GET as its
    // probe — without this branch, the pre-flight clears a session
    // whose target is permanently gone, BG Fetch resumes, and the next
    // chunk PUT fails with `bad-status`. 410 Gone signals "this
    // resource used to exist but is permanently gone, don't retry";
    // the client wipes its IDB row and re-inits from scratch on the
    // next pass.
    if ((await verifyScopeTargetAlive(session)) === "gone") {
      return gone("Upload target no longer exists");
    }

    return respond(uploadSessionStatusSchema, {
      uploadId: session.uploadId,
      receivedChunks: maskToList(session.receivedMask, session.totalChunks),
      totalChunks: session.totalChunks,
      chunkSize: session.chunkSize,
      expiresAt: session.expiresAt.toISOString(),
    });
  },
);

export const DELETE = withApiContext<{ uploadId: string }>(
  policies.session,
  async ({ ctx, params }) => {
    const { uploadId } = params;
    const result = await loadSessionForCtx(ctx, uploadId);
    // Idempotent — a session that's already gone returns 204 too. The
    // client uses DELETE as a fire-and-forget cleanup; we don't want it
    // to surface 404 for a session the GC sweep already collected.
    if (result.kind === "forbidden") return forbidden();
    if (result.kind === "ok") {
      await tearDownSession(result.session.submissionId, uploadId);
    }
    return new NextResponse(null, { status: 204 });
  },
);
