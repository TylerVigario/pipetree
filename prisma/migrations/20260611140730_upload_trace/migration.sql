-- CreateTable
CREATE TABLE "UploadTrace" (
    "id" SERIAL NOT NULL,
    "uploadId" TEXT NOT NULL,
    "attachmentId" INTEGER,
    "submissionId" INTEGER NOT NULL,
    "clientTabId" TEXT,
    "clientUserAgent" TEXT,
    "clientTrace" JSONB,
    "serverTrace" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UploadTrace_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "UploadTrace_uploadId_key" ON "UploadTrace"("uploadId");

-- CreateIndex
CREATE INDEX "UploadTrace_createdAt_idx" ON "UploadTrace"("createdAt");

-- CreateIndex
CREATE INDEX "UploadTrace_submissionId_idx" ON "UploadTrace"("submissionId");
