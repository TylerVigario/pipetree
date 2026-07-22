/**
 * In-place merge helpers for the submission editor's change stream —
 * transport-agnostic. The hook fetches /changes?since=<cursor>
 * (triggered by either an SSE delta or the 10s polling fallback);
 * these helpers diff the server response against local React state
 * and return either the same array reference (no change → no re-
 * render) or a new array with new/updated/removed records folded in.
 * The record the operator is currently editing is preserved by id so
 * background fetches don't clobber unsaved keystrokes.
 *
 * Conflict-modal semantics on the actively-edited record live in
 * `docs/entry/multi-device-editing.md`; this layer just keeps the
 * held record untouched.
 */

interface Versioned {
  id: number;
  updatedAt: Date | string;
}

/**
 * Replace `prev` with `next` only if anything actually changed —
 * different length, different ids in order, or any updatedAt moved.
 * Returns `prev` (same reference) when content is identical so
 * setState skips the re-render.
 *
 * If `preservedId` is non-null and that id exists in `prev`, the
 * local copy of that record stays in the result. Used to keep the
 * actively-edited entry/draft untouched.
 */
export function mergeVersionedById<T extends Versioned>(
  prev: T[],
  next: T[],
  preservedId: number | null,
): T[] {
  if (prev.length === next.length) {
    let identical = true;
    for (let i = 0; i < prev.length; i++) {
      if (prev[i].id !== next[i].id || String(prev[i].updatedAt) !== String(next[i].updatedAt)) {
        identical = false;
        break;
      }
    }
    if (identical) return prev;
  }

  if (preservedId === null) return next;
  const localPreserved = prev.find((x) => x.id === preservedId);
  if (!localPreserved) return next;

  const serverHasPreserved = next.some((x) => x.id === preservedId);
  return serverHasPreserved
    ? next.map((x) => (x.id === preservedId ? localPreserved : x))
    : [...next, localPreserved];
}

/**
 * Submission-level files (map / JSA / docs) don't carry updatedAt
 * in the editor's view model — replace by id-set equality only.
 */
export function mergeFilesById<T extends { id: number }>(prev: T[], next: T[]): T[] {
  if (prev.length === next.length) {
    let identical = true;
    for (let i = 0; i < prev.length; i++) {
      if (prev[i].id !== next[i].id) {
        identical = false;
        break;
      }
    }
    if (identical) return prev;
  }
  return next;
}
