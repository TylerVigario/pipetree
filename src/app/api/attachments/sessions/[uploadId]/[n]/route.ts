import { NextResponse } from "next/server";
import fs from "node:fs/promises";
import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { apiError, badRequest, forbidden, gone, notFound } from "@/lib/api-error";
import { uploadChunkPath } from "@/lib/uploads/paths";
import { isSessionExpired, loadSessionForCtx, verifyScopeTargetAlive } from "@/lib/uploads/session";
import { maskHas } from "@/lib/uploads/received-mask";

export const PUT = withApiContext<{ uploadId: string; n: string }>(
  policies.session,
  async ({ request, ctx, params }) => {
    const { uploadId, n: nRaw } = params;
    const n = Number.parseInt(nRaw, 10);
    if (!Number.isFinite(n) || n < 0) return notFound("Upload session");

    const result = await loadSessionForCtx(ctx, uploadId);
    if (result.kind === "not_found") return notFound("Upload session");
    if (result.kind === "forbidden") return forbidden();
    const session = result.session;

    if (isSessionExpired(session)) {
      // 410 Gone: the session is gone — terminal, the client fails the row and
      // retains the operator's file. (Now that /complete is idempotent, 410 is
      // no longer the finalize-race "done" code, so it cleanly means "gone".)
      return gone("Upload session expired");
    }
    // Scope-target liveness recheck: the entry/draft this upload is
    // attached to may have been soft-deleted (entry) or removed/
    // finalized (draft) since /init. Without this, the chunks would
    // PUT successfully and /complete would land an orphan Attachment
    // pointing at a tombstone. 410 → the client fails the row and cleans up.
    if ((await verifyScopeTargetAlive(session)) === "gone") {
      return gone("Upload target no longer exists");
    }
    if (n >= session.totalChunks) {
      return badRequest(`Chunk index out of range (totalChunks=${session.totalChunks})`);
    }

    // Validate chunk size against the session's negotiated `chunkSize`.
    // Final chunk may be smaller; every other chunk must match exactly.
    const isLastChunk = n === session.totalChunks - 1;
    const expectedFinalSize = session.fileSize - session.chunkSize * (session.totalChunks - 1);
    const expectedSize = isLastChunk ? expectedFinalSize : session.chunkSize;

    // Reject oversized bodies BEFORE buffering. Without this, a bad
    // client can ship a 1GB chunk against a 1MB session and we'd
    // memory-allocate the full body via `arrayBuffer()` before
    // discovering the mismatch. 413 is the right status for "size we'd
    // accept is bounded and you exceeded it."
    const contentLength = request.headers.get("content-length");
    if (contentLength !== null) {
      const declared = Number.parseInt(contentLength, 10);
      if (Number.isFinite(declared) && declared > expectedSize) {
        return apiError(
          413,
          "Payload Too Large",
          `Chunk Content-Length ${declared} exceeds expected ${expectedSize}`,
        );
      }
    }

    const arrayBuffer = await request.arrayBuffer();
    const chunk = Buffer.from(arrayBuffer);
    if (chunk.length !== expectedSize) {
      // Log server-side — these rejections were invisible (only the
      // client's Sentry capture hinted at them) while BG Fetch was
      // shipping wrong-size bodies on Android. actual vs
      // expected vs declared is the evidence an upstream bug report
      // (or a re-enable experiment) needs.
      console.warn("[uploads.chunk] size mismatch rejected", {
        uploadId,
        n,
        actual: chunk.length,
        expected: expectedSize,
        declaredContentLength: contentLength,
        isLastChunk,
        chunkSize: session.chunkSize,
        totalChunks: session.totalChunks,
        fileSize: session.fileSize,
        userAgent: request.headers.get("user-agent")?.slice(0, 120) ?? null,
      });
      if (chunk.length < expectedSize) {
        // Short body = the server didn't receive the complete request —
        // almost always a truncated/aborted chunk (mid-upload network reset),
        // which is retryable. 408 ("incomplete request received") is classified
        // transient client-side, so the client resends instead of giving up. A
        // client that keeps shipping short bodies still fails after the ladder.
        return apiError(
          408,
          "Request Timeout",
          `Chunk size ${chunk.length} is short of expected ${expectedSize} (truncated request body)`,
        );
      }
      // Over-long body: NOT retryable — resending the same too-large chunk
      // can't succeed, so a transient 408 would just burn the retry ladder.
      // The pre-buffer Content-Length check catches most; this is the backstop
      // when CL is absent/wrong (e.g. chunked transfer-encoding). 413 terminal.
      return apiError(
        413,
        "Payload Too Large",
        `Chunk size ${chunk.length} exceeds expected ${expectedSize}`,
      );
    }

    // Idempotent: if this chunk index is already marked received, the
    // disk file already exists. Treat the duplicate PUT as a no-op so
    // a client retry after a timeout doesn't churn.
    if (maskHas(session.receivedMask, n)) {
      return new NextResponse(null, { status: 204 });
    }

    const chunkPath = uploadChunkPath(session.submissionId, uploadId, n);
    await fs.writeFile(chunkPath, chunk);

    // Atomic single-bit OR via raw SQL. Background Fetch parallelizes
    // chunk PUTs (the browser fans out the request array), so multiple
    // chunks can hit this row simultaneously. A SELECT-then-UPDATE in a
    // transaction loses updates under concurrent writers: both reads see
    // the same mask, both ORs land on disjoint bytes, and the second
    // commit overwrites the first — one chunk's bit silently disappears
    // and /complete then 409s on `maskIsComplete`. Doing the OR in a
    // single UPDATE statement lets Postgres's row lock serialize the
    // writers, so concurrent PUTs always end with all bits set.
    const byteIndex = n >> 3;
    const bitInByte = 1 << (n & 7);
    await prisma.$executeRaw`
    UPDATE "UploadSession"
    SET "receivedMask" = SET_BYTE(
      "receivedMask",
      ${byteIndex},
      GET_BYTE("receivedMask", ${byteIndex}) | ${bitInByte}
    )
    WHERE "uploadId" = ${uploadId}
  `;

    return new NextResponse(null, { status: 204 });
  },
);
