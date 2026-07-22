/**
 * Bitmask helpers for `UploadSession.receivedMask`. One bit per chunk
 * index, LSB of byte 0 = chunk 0. Stored as Postgres `BYTEA` so the row
 * stays small even for 100-chunk uploads, and so concurrent chunk PUTs
 * can update with a byte-level OR instead of array-merge logic.
 *
 * The chunk PUT route reads the current mask, ORs in the incoming
 * chunk's bit, and writes the new mask back inside a transaction —
 * idempotent on duplicate chunk PUTs.
 *
 * See docs/platform/resumable-uploads.md.
 */

/** Allocate an empty mask sized for `totalChunks` bits. */
export function emptyMask(totalChunks: number): Buffer {
  if (totalChunks < 0) throw new RangeError("totalChunks must be >= 0");
  return Buffer.alloc(Math.ceil(totalChunks / 8));
}

/** True if chunk index `n` is set in the mask. */
export function maskHas(mask: Uint8Array, n: number): boolean {
  const byte = mask[n >> 3];
  if (byte === undefined) return false;
  return (byte & (1 << (n & 7))) !== 0;
}

/**
 * Return a new mask with chunk index `n` set. Caller is responsible
 * for persisting the result.
 */
export function maskSet(mask: Uint8Array, n: number): Buffer {
  const next = Buffer.from(mask);
  next[n >> 3] |= 1 << (n & 7);
  return next;
}

/** True iff every bit `0 .. totalChunks-1` is set. */
export function maskIsComplete(mask: Uint8Array, totalChunks: number): boolean {
  const fullBytes = totalChunks >> 3;
  for (let i = 0; i < fullBytes; i++) {
    if (mask[i] !== 0xff) return false;
  }
  const remainder = totalChunks & 7;
  if (remainder === 0) return true;
  const lastByte = mask[fullBytes] ?? 0;
  const expected = (1 << remainder) - 1;
  return (lastByte & expected) === expected;
}

/** Decode the mask into an ascending list of received chunk indexes. */
export function maskToList(mask: Uint8Array, totalChunks: number): number[] {
  const out: number[] = [];
  for (let n = 0; n < totalChunks; n++) {
    if (maskHas(mask, n)) out.push(n);
  }
  return out;
}
