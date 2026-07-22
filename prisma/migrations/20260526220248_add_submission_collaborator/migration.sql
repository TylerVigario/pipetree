-- CreateTable
CREATE TABLE "SubmissionCollaborator" (
    "submissionId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "addedById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubmissionCollaborator_pkey" PRIMARY KEY ("submissionId","userId")
);

-- CreateIndex
CREATE INDEX "SubmissionCollaborator_userId_idx" ON "SubmissionCollaborator"("userId");

-- CreateIndex
CREATE INDEX "SubmissionCollaborator_addedById_idx" ON "SubmissionCollaborator"("addedById");

-- AddForeignKey
ALTER TABLE "SubmissionCollaborator" ADD CONSTRAINT "SubmissionCollaborator_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionCollaborator" ADD CONSTRAINT "SubmissionCollaborator_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionCollaborator" ADD CONSTRAINT "SubmissionCollaborator_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
