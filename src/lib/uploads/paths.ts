/**
 * Filesystem layout for the upload-session staging area. Chunks land
 * under the owning submission's subtree so the existing
 * `rm -rf submissions/{id}/` cleanup invariant covers them too. Leading
 * dot keeps staging out of the regular category enumeration walks.
 *
 * See docs/platform/resumable-uploads.md "Storage layout" + cross-ref
 * to docs/platform/attachments.md "Path layout".
 */

import path from "node:path";
import { STORAGE_PATH } from "@/lib/settings";

export function uploadStagingDir(submissionId: number, uploadId: string): string {
  return path.join(STORAGE_PATH, "submissions", String(submissionId), ".uploads", uploadId);
}

export function uploadChunkPath(
  submissionId: number,
  uploadId: string,
  chunkIndex: number,
): string {
  return path.join(uploadStagingDir(submissionId, uploadId), `chunk-${chunkIndex}`);
}
