import path from "path";
import fs from "fs/promises";
import { STORAGE_PATH } from "@/lib/settings";

/**
 * Delete an uploaded file and its generated variants (_opt, _thumb)
 * from disk. Silently ignores missing files (ENOENT).
 *
 * `filePath` is the relative-to-`STORAGE_PATH` value stored on the
 * Attachment row. The function resolves it against the storage root
 * and refuses to operate if the resulting absolute path escapes that
 * root (defense-in-depth against a compromised or buggy `filePath`
 * leading to unlinks outside the storage tree). Containment is
 * validated BEFORE any fs op so a malformed path doesn't tear
 * through other-directory files in parallel.
 */
export async function unlinkWithVariants(filePath: string): Promise<void> {
  const resolvedStoragePath = path.resolve(STORAGE_PATH);
  const fullPath = path.resolve(path.join(resolvedStoragePath, filePath));
  const rel = path.relative(resolvedStoragePath, fullPath);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`unlinkWithVariants: filePath "${filePath}" escapes storage root`);
  }

  const stem = fullPath.replace(/\.\w+$/, "");
  const variants = [fullPath, `${stem}_opt.jpg`, `${stem}_thumb.jpg`];
  await Promise.all(
    variants.map((p) =>
      fs.unlink(p).catch((err) => {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
          console.error(`Failed to unlink ${p}: ${(err as NodeJS.ErrnoException).code}`);
        }
      }),
    ),
  );
}
