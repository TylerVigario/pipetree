import fs from "fs/promises";

/**
 * Write to a final path atomically: stage at `<path>.tmp.<pid>`, then
 * rename(2) onto the final path. The OS guarantees rename is atomic
 * on the same filesystem, so concurrent readers (`pipetree backup`'s
 * `tar`, an `rsync` off-host, an `ls` from journal) see either the
 * OLD file content or the NEW file content, never a truncated or
 * partially-written intermediate.
 *
 * The default `fs.writeFile` opens with O_WRONLY|O_CREAT|O_TRUNC,
 * which truncates the target to zero before any bytes land. A
 * reader hitting the file mid-write captures whatever's been
 * flushed so far — which is exactly the failure mode `pipetree
 * backup` would have if writes weren't atomic: a tar'd photo could
 * be 0 bytes or partial bytes, restorable but corrupt. Backup
 * integrity for the storage path depends on this helper being used
 * for every write into `STORAGE_PATH`.
 *
 * Cleanup discipline: if `writeFile` or `rename` throws, unlink the
 * tmpfile (best-effort — if the unlink also fails, the original
 * error wins). The `.<pid>` suffix prevents two concurrent writers
 * to the same final path from clobbering each other's tmpfile.
 */
export async function atomicWriteFile(
  path: string,
  data: Buffer | string | Uint8Array,
): Promise<void> {
  const tmpPath = `${path}.tmp.${process.pid}`;
  try {
    await fs.writeFile(tmpPath, data);
    await fs.rename(tmpPath, path);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => undefined);
    throw err;
  }
}
