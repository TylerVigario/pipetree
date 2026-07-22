/**
 * Server-side helpers for the resumable-upload session lifecycle.
 *
 * Authoritative state lives in `UploadSession` rows + on-disk staging
 * dirs (one per uploadId). This module is the seam between the route
 * handlers and Prisma — routes don't poke `prisma.uploadSession`
 * directly so the auth + scope + ownership invariants stay in one
 * place.
 *
 * See docs/platform/resumable-uploads.md.
 */

import fs from "node:fs/promises";
import prisma from "@/lib/db";
import { canAccessSubmission } from "@/lib/auth/guards";
import type { ApiContext } from "@/lib/auth/api-auth";
import { uploadStagingDir } from "./paths";

/** Default chunk size — 1 MB. Negotiable per session via init's body. */
export const DEFAULT_CHUNK_SIZE = 1 * 1024 * 1024;
/** Hard upper bound on chunk size. Anything bigger and a single chunk
 *  PUT may exceed iOS's ~30s background grace, defeating the purpose. */
export const MAX_CHUNK_SIZE = 4 * 1024 * 1024;
/** Hard lower bound — too many tiny chunks just wastes round trips. */
export const MIN_CHUNK_SIZE = 64 * 1024;

/** Sessions older than this with no `complete` are swept up by GC. */
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

/** Auth + ownership check for any operation on a session. Throws via
 *  the discriminated return type so callers can map cleanly to status
 *  codes. The session row carries `submissionId`; we resolve it
 *  through `canAccessSubmission` so owner, PM+, AND collaborators
 *  all admit. The /init route uses the same helper, so
 *  collaborators that pass /init don't get rejected at probe / chunk
 *  PUT / complete. */
export async function loadSessionForCtx(
  ctx: ApiContext,
  uploadId: string,
): Promise<
  | { kind: "ok"; session: NonNullable<Awaited<ReturnType<typeof findSessionWithOwner>>> }
  | { kind: "not_found" }
  | { kind: "forbidden" }
> {
  const session = await findSessionWithOwner(uploadId);
  if (!session) return { kind: "not_found" };
  if (!canAccessSubmission(ctx, session.submission)) return { kind: "forbidden" };
  return { kind: "ok", session };
}

async function findSessionWithOwner(uploadId: string) {
  return prisma.uploadSession.findUnique({
    where: { uploadId },
    include: {
      submission: {
        select: {
          userId: true,
          collaborators: { select: { userId: true } },
        },
      },
    },
  });
}

/** True if the session's `expiresAt` is in the past. The chunk PUT
 *  + complete + resume-probe routes return 410 Gone for expired ids
 *  so the client can re-init and resume from byte zero. */
export function isSessionExpired(session: { expiresAt: Date }): boolean {
  return session.expiresAt.getTime() < Date.now();
}

/** Recheck that the session's scope target (the SubmissionEntry or
 *  DraftEntry it's uploading to) is still alive. The /init route
 *  already checks this once at session creation; without a recheck
 *  on chunk PUT and /complete, an upload that started before a
 *  draft was discarded — or before an entry was soft-deleted —
 *  would land an orphan `Attachment` row pointing at a tombstone.
 *
 *  Returns null when the target is gone (caller should reject with
 *  409). The submission-scope path always returns ok (the session
 *  already FK'd a real submission via `submissionId`, and submissions
 *  don't have a soft-delete column). */
export async function verifyScopeTargetAlive(session: {
  scope: string;
  scopeId: number | null;
}): Promise<"ok" | "gone"> {
  if (session.scope === "entry" && session.scopeId !== null) {
    const entry = await prisma.submissionEntry.findUnique({
      where: { id: session.scopeId },
      select: { id: true },
    });
    return entry ? "ok" : "gone";
  }
  if (session.scope === "draft" && session.scopeId !== null) {
    const draft = await prisma.draftEntry.findUnique({
      where: { id: session.scopeId },
      select: { removedAt: true },
    });
    if (!draft || draft.removedAt !== null) return "gone";
    return "ok";
  }
  return "ok";
}

/** Fully tear down a session: delete the DB row, then remove the
 *  staging dir from disk. Used by DELETE /uploads/{id} and the GC
 *  sweep. Idempotent. The complete handler does its own
 *  delete-as-lock and only rms the dir.
 *
 *  DB delete first, rm second: if the DB delete fails, both states
 *  stay intact for retry. If the DB delete succeeds and rm fails, we
 *  leak chunk files on disk — but the sweep finds those (any session
 *  dir not backed by a row) and cleans up. The reverse ordering
 *  (rm first) had a worse failure mode: a transient DB failure after
 *  rm succeeded left the row backed by no chunks, and the next /complete
 *  attempt would error out at concat with no path to recover. */
export async function tearDownSession(submissionId: number, uploadId: string) {
  await prisma.uploadSession.deleteMany({ where: { uploadId } });
  await fs.rm(uploadStagingDir(submissionId, uploadId), { recursive: true, force: true });
}
