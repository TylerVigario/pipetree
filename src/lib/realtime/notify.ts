/**
 * Per-channel notify helpers — the call surface that mutation
 * endpoints use to fire a "something changed" delta over the
 * realtime transport. See docs/platform/realtime.md "Server side /
 * Broadcast call sites".
 *
 * Why a sibling to the registry: this layer owns the message shape
 * (`{ kind: "delta" }`) so route handlers don't construct it
 * inline. Future event kinds (presence, errors) extend the shape
 * here, not at every call site. The registry stays as a pure
 * data-structure module.
 *
 * Call AFTER the DB write commits — never inside a `prisma.$transaction`
 * callback. A broadcast that fires before commit and the transaction
 * then rolls back would tell clients to refetch a state that didn't
 * actually change.
 *
 * No-broadcast scenarios (forget the call, channel has no subscribers,
 * etc.) degrade gracefully: clients get the change on the next
 * `/changes?since=` polling-fallback fetch. Not a correctness bug.
 */

import { broadcast } from "./registry";

export function notifySubmissionChange(submissionId: number): void {
  broadcast(`submission:${submissionId}`, { kind: "delta" });
}
