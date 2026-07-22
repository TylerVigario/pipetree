/**
 * Draft-finalize helpers used by every typed entry POST route that
 * accepts `fromDraftId`. Centralizes the soft-delete + 410 Gone
 * contract so all 17 typed routes stay in lockstep.
 *
 * Spec: `docs/entry/multi-device-editing.md` § "Draft POST (finalize)
 * — 404 → 410 distinction".
 */

import { NextResponse } from "next/server";
import prisma from "@/lib/db";
import type { ProblemDetails } from "@/lib/api-error";
import type { EntryType } from "@/lib/enum-metadata";
import type { PrismaTx } from "@/lib/submissions/entries/shared";

export interface DraftGoneResponse extends ProblemDetails {
  finalizedEntryId: number | null;
}

/**
 * 410 Gone response — the draft has already been finalized by another
 * device. `finalizedEntryId` may be null if the entry was subsequently
 * deleted (FK SetNull); the "gone" signal remains accurate either way.
 */
export function draftFinalizedResponse(
  finalizedEntryId: number | null,
): NextResponse<DraftGoneResponse> {
  return NextResponse.json(
    {
      type: "/errors/draft-finalized",
      title: "Draft already finalized",
      status: 410,
      detail: "Another device already finalized this draft.",
      finalizedEntryId,
    },
    { status: 410 },
  );
}

export type FinalizeValidation =
  | {
      ok: true;
      draft: {
        id: number;
        submissionId: number;
        entryType: EntryType;
      };
    }
  | { ok: false; response: NextResponse };

/**
 * Validate that a `fromDraftId` passed to a typed entry POST refers
 * to an active draft in this submission, with a matching entryType.
 * Returns either `{ ok: true, draft }` on success, or `{ ok: false,
 * response }` the handler can return directly.
 *
 * Four cases:
 * 1. Draft not found → 404.
 * 2. Draft's submission doesn't match the URL submissionId → 404.
 * 3. Draft already finalized (`finalizedAsEntryId` non-null OR row
 *    absent because it was finalized-then-deleted) → 410 Gone.
 * 4. Draft's entryType doesn't match the URL's typed route → 400.
 */
export async function validateDraftForFinalize(args: {
  draftId: number;
  submissionId: number;
  expectedEntryType: EntryType;
  expectedTypeName: string;
}): Promise<FinalizeValidation> {
  const { draftId, submissionId, expectedEntryType, expectedTypeName } = args;

  const draft = await prisma.draftEntry.findUnique({
    where: { id: draftId },
    select: {
      id: true,
      submissionId: true,
      entryType: true,
      finalizedAsEntryId: true,
      removedAt: true,
    },
  });

  if (!draft || draft.submissionId !== submissionId) {
    return {
      ok: false,
      response: NextResponse.json(
        { type: "/errors/not-found", title: "Draft not found", status: 404 },
        { status: 404 },
      ),
    };
  }

  // Draft is gone (finalized OR discarded by another device). 410 with
  // the entry id when the gone-state is finalize, null when discard —
  // the client treats both as "draft tombstone, clean up local state".
  if (draft.removedAt !== null) {
    return { ok: false, response: draftFinalizedResponse(draft.finalizedAsEntryId) };
  }

  if (draft.entryType !== expectedEntryType) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          type: "/errors/bad-request",
          title: "Bad request",
          status: 400,
          detail: `Draft entryType does not match ${expectedTypeName}`,
        },
        { status: 400 },
      ),
    };
  }

  return {
    ok: true,
    draft: {
      id: draft.id,
      submissionId: draft.submissionId,
      entryType: draft.entryType,
    },
  };
}

/**
 * Thrown inside `finalizeDraft` when another transaction has already
 * claimed this draft (its `finalizedAsEntryId` became non-null between
 * `validateDraftForFinalize` and the tx committing). Caller catches
 * and returns 410 with the winning entry id.
 */
export class DraftAlreadyFinalizedError extends Error {
  readonly finalizedEntryId: number | null;
  constructor(finalizedEntryId: number | null) {
    super("Draft already finalized by another transaction");
    this.name = "DraftAlreadyFinalizedError";
    this.finalizedEntryId = finalizedEntryId;
  }
}

/**
 * Soft-finalize the draft inside a typed-entry-POST transaction.
 *
 * Claim-then-write: the `updateMany` below is filtered on
 * `finalizedAsEntryId: null`, so Postgres serializes competing
 * transactions via row-level locking. Whichever tx commits first
 * wins (count = 1); the loser sees count = 0, throws
 * DraftAlreadyFinalizedError, and the entire transaction (including
 * the entry row the loser just created) rolls back. This closes the
 * check-then-act race in `validateDraftForFinalize` — validation
 * still runs outside the tx for the happy path, but the authoritative
 * claim happens here atomically.
 *
 * Reassigns draft-attached photos to the new entry before the claim
 * so Attachment.draft cascades don't drop them on a future tombstone
 * cleanup.
 *
 * Must be called inside the same `$transaction` that creates the
 * entry. Caller passes the `tx` client + the just-created entry id.
 */
export async function finalizeDraft(
  tx: PrismaTx,
  args: { draftId: number; entryId: number },
): Promise<void> {
  // Atomic claim — only one concurrent tx can flip finalizedAsEntryId
  // from null to a real id. Loser gets count = 0. `removedAt` is set
  // in the same write so the unified active-draft filter
  // (`removedAt IS NULL`) drops the row on the next read; the
  // delta endpoint reads `removedAt > since` to surface the deletion.
  const claim = await tx.draftEntry.updateMany({
    where: { id: args.draftId, finalizedAsEntryId: null, removedAt: null },
    data: { finalizedAsEntryId: args.entryId, removedAt: new Date() },
  });
  if (claim.count === 0) {
    // Re-read to recover the winning entry id for the 410 response.
    const winner = await tx.draftEntry.findUnique({
      where: { id: args.draftId },
      select: { finalizedAsEntryId: true },
    });
    throw new DraftAlreadyFinalizedError(winner?.finalizedAsEntryId ?? null);
  }
  // Attachments attached to the draft now belong to the winning entry.
  await tx.attachment.updateMany({
    where: { draftId: args.draftId },
    data: { draftId: null, entryId: args.entryId },
  });

  // In-flight chunked upload sessions targeting this draft are
  // re-pointed at the winning entry. Without this, an upload that
  // was mid-flight when the draft finalized would see its scope
  // target go "gone" on the next chunk PUT (verifyScopeTargetAlive
  // → 409), BG Fetch reports `bad-status`, and the upload becomes
  // unrecoverable — the operator's chunks already on disk are
  // wasted. Updating scope + scopeId here lets the in-flight
  // PUTs succeed against the new entry on the next chunk.
  await tx.uploadSession.updateMany({
    where: { scope: "draft", scopeId: args.draftId },
    data: { scope: "entry", scopeId: args.entryId },
  });
}
