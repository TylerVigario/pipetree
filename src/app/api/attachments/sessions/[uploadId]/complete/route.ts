import { NextResponse } from "next/server";
import { CaptureSource } from "@/lib/enum-metadata";
import fs from "node:fs/promises";
import prisma from "@/lib/db";
import { withApiContext, policies } from "@/lib/api/with-api-context";
import { badRequest, conflict, forbidden, gone, notFound } from "@/lib/api-error";
import {
  saveAttachment,
  SaveAttachmentError,
  type AttachmentScope,
} from "@/lib/attachments/save-attachment";
import type { PhotoCaptureMetadata } from "@/lib/files/photo-metadata";
import { uploadChunkPath, uploadStagingDir } from "@/lib/uploads/paths";
import { isSessionExpired, loadSessionForCtx, verifyScopeTargetAlive } from "@/lib/uploads/session";
import { canAccessSubmission } from "@/lib/auth/guards";
import { maskIsComplete, maskToList } from "@/lib/uploads/received-mask";
import { uploadCompleteBodySchema } from "@/lib/schemas/upload-complete";
import { Prisma } from "@generated/prisma/client";
import { currentContext } from "@/lib/audit/record-event";
import { notifySubmissionChange } from "@/lib/realtime/notify";
import { respond } from "@/lib/api/respond";
import { attachmentReadSchema } from "@/lib/submissions/entries/read-schemas";

export const POST = withApiContext<{ uploadId: string }>(
  policies.session,
  async ({ request, ctx, params }) => {
    const { uploadId } = params;

    // OPTIONAL e2e-trace body (see schemas/upload-complete.ts). The
    // page-side finalizer ships its lifecycle journey; the SW and
    // older clients send nothing. Absent/invalid bodies are silently
    // dropped — diagnostics never gate the finalize.
    const rawBody: unknown = await request.json().catch(() => null);
    const parsedBody = uploadCompleteBodySchema.safeParse(rawBody);
    const clientTrace = parsedBody.success ? parsedBody.data.clientTrace : null;

    const result = await loadSessionForCtx(ctx, uploadId);
    if (result.kind === "not_found") {
      // Session row gone — disambiguated by the idempotent link. Either it was
      // already finalized (the winner deletes the session as its claim, then
      // commits saveAttachment; the attachment is linked by uploadId) → return
      // that real attachment; or it never existed / expired-and-swept → not
      // found. Bounded-wait because the claim deletes the session BEFORE the
      // attachment commits, so a just-after-finalize lookup can race the
      // winner's still-in-flight saveAttachment (e.g. sharp transcoding).
      const existing = await awaitCompletedAttachment(uploadId);
      // Access-gate: this path bypasses loadSessionForCtx (the session row is
      // gone), so authorize against the attachment's submission before
      // returning it — otherwise an authenticated caller holding a foreign
      // uploadId could read someone else's attachment. Unauthorized is treated
      // as not-found so existence isn't leaked.
      if (existing && canAccessSubmission(ctx, existing.submission)) {
        return respond(attachmentReadSchema, existing, { status: 200 });
      }
      return notFound("Upload session");
    }
    if (result.kind === "forbidden") return forbidden();
    const session = result.session;

    if (isSessionExpired(session)) {
      // Session row still present ⇒ NOT finalized (the claim deletes it on
      // finalize), so no attachment can exist for it — the upload is genuinely
      // lost (chunks may already be swept). 410 Gone: terminal, the client
      // fails the row and keeps the operator's file for a re-upload.
      return gone("Upload session expired");
    }

    // Scope-target liveness recheck before the destructive claim. If
    // the entry/draft has been removed since /init, finalizing would
    // create an orphan `Attachment` row pointing at a tombstone.
    if ((await verifyScopeTargetAlive(session)) === "gone") {
      return gone("Upload target no longer exists");
    }

    if (!maskIsComplete(session.receivedMask, session.totalChunks)) {
      const received = maskToList(session.receivedMask, session.totalChunks);
      // 409 Conflict, textbook: the finalize request conflicts with the
      // resource's current (incomplete) state, and it's resolvable +
      // resubmittable — re-upload the missing chunks and re-complete. The
      // client classifies 409 as transient and resumes. 409 means *only*
      // "incomplete" (gone states are 410), so no disambiguating type.
      return conflict(
        `Upload incomplete (${received.length}/${session.totalChunks} chunks). Resume from /api/attachments/sessions/${uploadId}.`,
      );
    }

    // Stream-concatenate the chunks into a single Buffer. For the
    // submission-editor's photo sizes (≤20 MB) this is well under typical
    // request budgets; if videos arrive later, switch to streaming pipe
    // through to a temp file.
    const buffers: Buffer[] = [];
    for (let i = 0; i < session.totalChunks; i++) {
      const buf = await fs.readFile(uploadChunkPath(session.submissionId, uploadId, i));
      buffers.push(buf);
    }
    const merged = Buffer.concat(buffers);
    if (merged.length !== session.fileSize) {
      return badRequest(
        `Concatenated size ${merged.length} does not match init fileSize ${session.fileSize}`,
      );
    }

    // Wrap in a Web `File` so `saveAttachment` (and saveImageUpload's
    // arrayBuffer + name + type plumbing) sees the same shape it would
    // have seen from a multipart upload. Node 24 has File globally.
    const file = new File([merged], session.fileName, { type: session.fileType });

    const scope: AttachmentScope =
      session.scope === "submission"
        ? { kind: "submission", submissionId: session.submissionId }
        : session.scope === "entry"
          ? { kind: "entry", submissionId: session.submissionId, entryId: session.scopeId! }
          : { kind: "draft", submissionId: session.submissionId, draftId: session.scopeId! };

    // Image metadata was JSON-serialized at init — capturedAt comes back
    // as a string, so coerce the one Date field. Other fields are already
    // numbers/strings in the right shape.
    const imageMetadata = decodeImageMetadata(session.imageMetadata);

    // Acquire the finalization lock by atomically deleting the session
    // row. Page and SW race to call /complete on Android Chromium —
    // `backgroundfetchsuccess` and the page's poll-win can fire within
    // milliseconds. Without this guard, both pass loadSession + run
    // saveAttachment, ending up with two duplicate Attachment rows
    // pointing at two duplicate disk blobs. `deleteMany` is the
    // smallest cross-DB primitive that lets us answer "did THIS caller
    // win?" — winner sees count: 1, loser sees count: 0.
    const claim = await prisma.uploadSession.deleteMany({ where: { uploadId } });
    if (claim.count === 0) {
      // Lost the race. The winner deleted the session and is committing
      // saveAttachment. Wait (bounded) for its uploadId-linked attachment to
      // land and return that REAL attachment — idempotent, no guessing. If it
      // never appears the winner died mid-save: 410, the loser fails cleanly
      // and the operator's file is retained for a re-upload.
      const winner = await awaitCompletedAttachment(uploadId);
      // ctx already passed loadSessionForCtx for this session above; re-check
      // the resolved attachment's submission anyway, for defense in depth and
      // uniformity with the not_found path.
      if (winner && canAccessSubmission(ctx, winner.submission)) {
        return respond(attachmentReadSchema, winner, { status: 200 });
      }
      return gone("Upload finalization did not complete");
    }

    // Build the audit-event spec up-front so recordEvent can fire
    // inside saveAttachment's transaction. Draft-scope uploads still
    // aren't audited — drafts are pre-finalize workspace and the
    // legacy draft path didn't audit either. Without ctx.userId there's
    // no actor to attribute the event to, so skip it then too.
    const auditEvent =
      ctx.userId != null && session.scope !== "draft"
        ? await currentContext(ctx, request)
        : undefined;

    let attachment;
    const saveStartedAt = Date.now();
    try {
      attachment = await saveAttachment({
        scope,
        file,
        category: session.category,
        caption: session.caption ?? null,
        imageMetadata,
        auditEvent,
        // Idempotency link: a re-`complete` or finalize-race loser looks this
        // attachment up by uploadId instead of guessing "done".
        uploadId,
      });
    } catch (err) {
      if (err instanceof SaveAttachmentError) {
        // Log so flooding 4xx complete-failures from one operator
        // surface server-side instead of being invisible.
        console.warn("[uploads.complete] saveAttachment failed", {
          uploadId,
          scope: session.scope,
          scopeId: session.scopeId,
          category: session.category,
          status: err.httpStatus,
          message: err.message,
        });
        // We already won the lock and deleted the session row, so
        // there's no path to retry — the staging chunks are about to
        // be removed below. SaveAttachmentError on validation
        // (category mismatch, disallowed MIME, etc.) is for things
        // the client could have caught earlier; treating it as
        // permanent is correct.
        await fs.rm(uploadStagingDir(session.submissionId, uploadId), {
          recursive: true,
          force: true,
        });
        return NextResponse.json({ error: err.message }, { status: err.httpStatus });
      }
      console.error("[uploads.complete] unexpected error", { uploadId, err });
      throw err;
    }

    // Staging dir cleanup. Session row was deleted by the claim above.
    await fs.rm(uploadStagingDir(session.submissionId, uploadId), {
      recursive: true,
      force: true,
    });

    // Audit event was recorded inside saveAttachment's transaction
    // (see auditEvent prop above) — atomic with the attachment row
    // insert.

    // E2E trace — the flight recorder lands with the aircraft.
    // Sidecar row, no FKs, TTL-pruned by uploads:sweep; rendered by
    // `pipetree uploads:trace <uploadId>`. try/catch: diagnostics
    // must never fail an already-finalized upload.
    try {
      await prisma.uploadTrace.create({
        data: {
          uploadId,
          attachmentId: attachment.id,
          submissionId: session.submissionId,
          clientTabId: session.clientTabId,
          clientUserAgent: session.clientUserAgent,
          clientTrace: clientTrace ? (clientTrace as Prisma.InputJsonValue) : Prisma.DbNull,
          serverTrace: {
            // Scope target — "which entry/draft did this land
            // on" without joining the Attachment row (which may be
            // deleted later; the trace outlives it).
            scope: session.scope,
            scopeId: session.scopeId,
            initAt: session.createdAt.toISOString(),
            completedAt: new Date().toISOString(),
            receivedChunks: session.totalChunks, // mask verified complete above
            totalChunks: session.totalChunks,
            fileSize: session.fileSize,
            fileType: session.fileType,
            saveAttachmentMs: Date.now() - saveStartedAt,
            // The page finalizer ships a trace body; the SW (and older
            // clients) post bodyless — "unknown" rather than "sw"
            // because bodyless-page is indistinguishable.
            finalizedBy: clientTrace ? "page" : "unknown",
          },
        },
      });
    } catch (err) {
      console.warn("[uploads.complete] trace write failed", { uploadId, err });
    }

    notifySubmissionChange(session.submissionId);
    return respond(attachmentReadSchema, attachment, { status: 201 });
  },
);

/** The attachment an earlier/concurrent /complete already produced for this
 *  upload, by the unique `Attachment.uploadId`. The basis for idempotent
 *  finalize — a re-complete or finalize-race loser returns the REAL attachment
 *  instead of guessing "done". Includes imageMetadata/pdfMetadata so the
 *  serialized 200 matches the winner's 201, plus the submission's access
 *  fields so the caller can be authorized before it's returned (the not_found
 *  / claim-loss paths bypass loadSessionForCtx, so they must re-check access
 *  here — `respond` strips the extra `submission` key against the schema). */
function findCompletedAttachment(uploadId: string) {
  return prisma.attachment.findUnique({
    where: { uploadId },
    include: {
      imageMetadata: true,
      pdfMetadata: true,
      submission: { select: { userId: true, collaborators: { select: { userId: true } } } },
    },
  });
}

/** Wait (bounded ~4s) for the finalize-race WINNER to commit its attachment,
 *  then return it. The winner won the delete-claim and is mid-saveAttachment;
 *  its uploadId-linked Attachment becomes visible once that transaction
 *  commits. Returns null if it never lands (winner died mid-save, or this is a
 *  genuinely-unknown uploadId).
 *
 *  Exponential backoff, not a fixed poll: same ~4s ceiling but ~half a dozen
 *  queries instead of 20+, so a never-committing uploadId (a stale retry or an
 *  abusive caller) doesn't amplify into a DB-query storm. The first few probes
 *  are quick — a hot saveAttachment commits in well under a second. */
const FINALIZE_WAIT_CEILING_MS = 4000;

async function awaitCompletedAttachment(uploadId: string) {
  const deadline = Date.now() + FINALIZE_WAIT_CEILING_MS;
  let delay = 25;
  for (;;) {
    const found = await findCompletedAttachment(uploadId);
    if (found) return found;
    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    // Cap the sleep to the remaining budget so the total wait is truly bounded
    // by the ceiling — no overshoot, and no extra probe past the deadline.
    await new Promise((resolve) => setTimeout(resolve, Math.min(delay, remaining)));
    delay = Math.min(delay * 2, 1000);
  }
}

function decodeImageMetadata(raw: unknown): PhotoCaptureMetadata | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const capturedAtStr = typeof o.capturedAt === "string" ? o.capturedAt : null;
  const captureSource = o.captureSource;
  if (
    !capturedAtStr ||
    (captureSource !== CaptureSource.camera && captureSource !== CaptureSource.library)
  ) {
    return null;
  }
  return {
    capturedAt: new Date(capturedAtStr),
    captureSource,
    latitude: typeof o.latitude === "number" ? o.latitude : null,
    longitude: typeof o.longitude === "number" ? o.longitude : null,
    gpsAccuracy: typeof o.gpsAccuracy === "number" ? o.gpsAccuracy : null,
    heading: typeof o.heading === "number" ? o.heading : null,
    headingAccuracy: typeof o.headingAccuracy === "number" ? o.headingAccuracy : null,
    pitch: typeof o.pitch === "number" ? o.pitch : null,
    orientation: typeof o.orientation === "string" ? o.orientation : null,
  };
}
