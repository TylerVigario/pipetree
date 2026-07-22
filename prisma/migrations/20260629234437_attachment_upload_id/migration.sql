-- Idempotent finalize: link each Attachment to the upload session that
-- produced it (resumable path; null for legacy/direct uploads). A finalize-
-- race loser, or any re-complete of an already-finalized upload, looks the
-- real attachment up by uploadId.
--
-- Additive + nullable + unique, so it is SCHEMA-safe to apply before the
-- restart: the old runtime ignores the column. Note this is schema-safety
-- only — while the old code is still serving it creates attachments with
-- uploadId = NULL, so the idempotency guarantee itself takes effect only once
-- the new code is running and writing uploadId. (Forward-only; the window is
-- the usual migrate-then-restart gap, not a correctness hazard.)

-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "uploadId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Attachment_uploadId_key" ON "Attachment"("uploadId");
