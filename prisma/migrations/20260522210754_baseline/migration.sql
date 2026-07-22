-- Baseline migration: replaces the 40-migration chain dropped at squash
-- time. Generated from prisma/schema.prisma via `prisma migrate diff
-- --from-empty --to-schema --script`. Runs once against an empty DB on
-- fresh installs; on the existing prod instance it's marked as applied
-- (no replay) via `prisma migrate resolve --applied`.

SET lock_timeout = '5s';
SET statement_timeout = '30s';

-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "SubmissionStatus" AS ENUM ('draft', 'submitted', 'archived');

-- CreateEnum
CREATE TYPE "EntryType" AS ENUM ('mainline_inspection', 'lateral_inspection', 'branch_inspection', 'customer_access', 'mainline_jetting_request', 'lateral_jetting_request', 'branch_jetting_request', 'mainline_jetting', 'lateral_jetting', 'branch_jetting', 'lateral_cleaning', 'branch_cleaning', 'lateral_cleanout_request', 'branch_cleanout_request', 'lateral_cleanout_install', 'branch_cleanout_install', 'traffic_control_request', 'repair_request', 'note', 'address_note');

-- CreateEnum
CREATE TYPE "AttachmentCategory" AS ENUM ('map', 'jsa', 'document', 'other_submission', 'usa_marks', 'proposed_location', 'install_before', 'install_after', 'access_point', 'before_work', 'after_work', 'property_marks', 'damaged_equipment', 'traffic_location', 'other_entry');

-- CreateEnum
CREATE TYPE "PipeType" AS ENUM ('mainline', 'lateral', 'branch');

-- CreateEnum
CREATE TYPE "PipeSystem" AS ENUM ('sewer', 'storm');

-- CreateEnum
CREATE TYPE "Direction" AS ENUM ('upstream', 'downstream');

-- CreateEnum
CREATE TYPE "ResultCode" AS ENUM ('success', 'questionable', 'unsuccessful');

-- CreateEnum
CREATE TYPE "CleaningMethod" AS ENUM ('bladder', 'manual_rodding', 'flex_shaft', 'powered_rodder', 'other');

-- CreateEnum
CREATE TYPE "SurfaceType" AS ENUM ('dirt', 'concrete', 'asphalt', 'landscaping', 'other');

-- CreateEnum
CREATE TYPE "QcStatus" AS ENUM ('flagged', 'rejected', 'accepted');

-- CreateEnum
CREATE TYPE "AccessOutcome" AS ENUM ('no_answer', 'scheduled', 'denied', 'tag_left');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('created', 'edited', 'submitted', 'reopened', 'locked', 'unlocked', 'auto_locked', 'archived', 'unarchived', 'updated', 'finalized', 'qc_reviewed', 'verification_step', 'deleted', 'file_uploaded', 'file_deleted', 'reordered');

-- CreateEnum
CREATE TYPE "FileType" AS ENUM ('pdf', 'image', 'video');

-- CreateEnum
CREATE TYPE "AuditSource" AS ENUM ('session', 'service_token', 'system');

-- CreateEnum
CREATE TYPE "TapObligationLevel" AS ENUM ('full', 'pl', 'nr');

-- CreateEnum
CREATE TYPE "BranchTapObligationLevel" AS ENUM ('requested', 'not_requested');

-- CreateEnum
CREATE TYPE "AccessPointType" AS ENUM ('MH', 'CO', 'CB', 'M', 'F', 'B', 'PL', 'CAP', 'EWZ');

-- CreateTable
CREATE TABLE "Attachment" (
    "id" SERIAL NOT NULL,
    "submissionId" INTEGER NOT NULL,
    "entryId" INTEGER,
    "draftId" INTEGER,
    "category" "AttachmentCategory" NOT NULL,
    "filePath" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "fileType" "FileType" NOT NULL,
    "caption" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "Attachment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImageMetadata" (
    "attachmentId" INTEGER NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL,
    "captureSource" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "gpsAccuracy" DOUBLE PRECISION,
    "heading" DOUBLE PRECISION,
    "headingAccuracy" DOUBLE PRECISION,
    "pitch" DOUBLE PRECISION,
    "orientation" TEXT,

    CONSTRAINT "ImageMetadata_pkey" PRIMARY KEY ("attachmentId")
);

-- CreateTable
CREATE TABLE "PdfMetadata" (
    "attachmentId" INTEGER NOT NULL,
    "pageCount" INTEGER NOT NULL,
    "title" TEXT,
    "author" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,

    CONSTRAINT "PdfMetadata_pkey" PRIMARY KEY ("attachmentId")
);

-- CreateTable
CREATE TABLE "VideoMetadata" (
    "attachmentId" INTEGER NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "codec" TEXT,
    "capturedAt" TIMESTAMP(3),
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,

    CONSTRAINT "VideoMetadata_pkey" PRIMARY KEY ("attachmentId")
);

-- CreateTable
CREATE TABLE "UploadSession" (
    "id" SERIAL NOT NULL,
    "uploadId" TEXT NOT NULL,
    "submissionId" INTEGER NOT NULL,
    "scope" TEXT NOT NULL,
    "scopeId" INTEGER,
    "category" "AttachmentCategory" NOT NULL,
    "caption" TEXT,
    "fileName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "fileType" TEXT NOT NULL,
    "chunkSize" INTEGER NOT NULL,
    "totalChunks" INTEGER NOT NULL,
    "receivedMask" BYTEA NOT NULL,
    "imageMetadata" JSONB,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UploadSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" SERIAL NOT NULL,
    "username" TEXT NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "onboardedAt" TIMESTAMP(3),
    "emailVerified" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT NOT NULL DEFAULT '',
    "image" TEXT,
    "displayUsername" TEXT,
    "role" TEXT NOT NULL DEFAULT 'operator',
    "banned" BOOLEAN NOT NULL DEFAULT false,
    "banReason" TEXT,
    "banExpires" TIMESTAMP(3),
    "initials" TEXT NOT NULL,
    "truckId" INTEGER,
    "notifyNewSubmissions" BOOLEAN NOT NULL DEFAULT false,
    "notifyReminders" BOOLEAN NOT NULL DEFAULT true,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "token" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "impersonatedBy" TEXT,
    "deviceFingerprint" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Account" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "accountId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMP(3),
    "refreshTokenExpiresAt" TIMESTAMP(3),
    "scope" TEXT,
    "password" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Verification" (
    "id" SERIAL NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Verification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Truck" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "friendlyName" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Truck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Client" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Client_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Project" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "clientId" INTEGER NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "houseNumber" TEXT,
    "streetName" TEXT,
    "address" TEXT,
    "placeId" TEXT,
    "radius" DOUBLE PRECISION NOT NULL DEFAULT 804.672,
    "locationLocked" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SentNotification" (
    "id" SERIAL NOT NULL,
    "type" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'email',
    "sentAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SentNotification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Settings" (
    "id" INTEGER NOT NULL,
    "softCutoffTime" TEXT NOT NULL DEFAULT '15:30',
    "hardCutoffTime" TEXT NOT NULL DEFAULT '19:30',
    "appName" TEXT NOT NULL DEFAULT 'Pipetree',
    "appShortName" TEXT,
    "appOwner" TEXT,
    "logoFile" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Submission" (
    "id" SERIAL NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "userId" INTEGER NOT NULL,
    "truckId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "status" "SubmissionStatus" NOT NULL,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "isLate" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "hoursWorked" DOUBLE PRECISION,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Submission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubmissionAudit" (
    "id" SERIAL NOT NULL,
    "submissionId" INTEGER NOT NULL,
    "userId" INTEGER,
    "action" "AuditAction" NOT NULL,
    "source" "AuditSource" NOT NULL DEFAULT 'session',
    "tokenId" INTEGER,
    "diff" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubmissionAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubmissionEntry" (
    "id" SERIAL NOT NULL,
    "submissionId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "entryType" "EntryType" NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "SubmissionEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Property" (
    "id" SERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "houseNumber" TEXT NOT NULL,
    "streetName" TEXT NOT NULL,
    "placeId" TEXT,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Property_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MainlineInspection" (
    "id" INTEGER NOT NULL,
    "pipeSystem" "PipeSystem" NOT NULL,
    "fromType" "AccessPointType" NOT NULL,
    "fromId" TEXT NOT NULL,
    "toType" "AccessPointType" NOT NULL,
    "toId" TEXT NOT NULL,
    "direction" "Direction" NOT NULL,
    "isContinuation" BOOLEAN NOT NULL DEFAULT false,
    "distance" DOUBLE PRECISION NOT NULL,
    "resultCode" "ResultCode" NOT NULL,
    "depthFrom" INTEGER,
    "depthTo" INTEGER,
    "visualOnly" BOOLEAN NOT NULL DEFAULT false,
    "qcStatus" "QcStatus",
    "qcNotes" TEXT,
    "videoReceivedBy" INTEGER,
    "videoReceivedAt" TIMESTAMP(3),
    "mapUpdatedBy" INTEGER,
    "mapUpdatedAt" TIMESTAMP(3),

    CONSTRAINT "MainlineInspection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LateralInspection" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "building" TEXT,
    "lateralId" TEXT NOT NULL,
    "pipeSystem" "PipeSystem" NOT NULL,
    "fromType" "AccessPointType" NOT NULL,
    "fromId" TEXT NOT NULL,
    "toType" "AccessPointType" NOT NULL,
    "toId" TEXT NOT NULL,
    "direction" "Direction" NOT NULL,
    "isContinuation" BOOLEAN NOT NULL DEFAULT false,
    "distance" DOUBLE PRECISION NOT NULL,
    "resultCode" "ResultCode" NOT NULL,
    "depthFrom" INTEGER,
    "depthTo" INTEGER,
    "visualOnly" BOOLEAN NOT NULL DEFAULT false,
    "qcStatus" "QcStatus",
    "qcNotes" TEXT,
    "videoReceivedBy" INTEGER,
    "videoReceivedAt" TIMESTAMP(3),
    "mapUpdatedBy" INTEGER,
    "mapUpdatedAt" TIMESTAMP(3),

    CONSTRAINT "LateralInspection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchInspection" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "building" TEXT,
    "lateralId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "pipeSystem" "PipeSystem" NOT NULL,
    "fromType" "AccessPointType" NOT NULL,
    "fromId" TEXT NOT NULL,
    "toType" "AccessPointType" NOT NULL,
    "toId" TEXT NOT NULL,
    "direction" "Direction" NOT NULL,
    "isContinuation" BOOLEAN NOT NULL DEFAULT false,
    "distance" DOUBLE PRECISION NOT NULL,
    "resultCode" "ResultCode" NOT NULL,
    "depthFrom" INTEGER,
    "depthTo" INTEGER,
    "visualOnly" BOOLEAN NOT NULL DEFAULT false,
    "qcStatus" "QcStatus",
    "qcNotes" TEXT,
    "videoReceivedBy" INTEGER,
    "videoReceivedAt" TIMESTAMP(3),
    "mapUpdatedBy" INTEGER,
    "mapUpdatedAt" TIMESTAMP(3),

    CONSTRAINT "BranchInspection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CustomerAccess" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "attemptTime" TIME(0) NOT NULL,
    "outcome" "AccessOutcome" NOT NULL,
    "scheduledReturn" TIMESTAMP(3),
    "contactName" TEXT,
    "contactPhone" TEXT,

    CONSTRAINT "CustomerAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MainlineJettingRequest" (
    "id" INTEGER NOT NULL,
    "pipeSystem" "PipeSystem" NOT NULL,
    "fromType" "AccessPointType" NOT NULL,
    "fromId" TEXT NOT NULL,
    "toType" "AccessPointType" NOT NULL,
    "toId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "MainlineJettingRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LateralJettingRequest" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "lateralId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "LateralJettingRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchJettingRequest" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "lateralId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "BranchJettingRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MainlineJetting" (
    "id" INTEGER NOT NULL,
    "pipeSystem" "PipeSystem" NOT NULL,
    "fromType" "AccessPointType" NOT NULL,
    "fromId" TEXT NOT NULL,
    "toType" "AccessPointType" NOT NULL,
    "toId" TEXT NOT NULL,
    "passes" INTEGER NOT NULL,
    "dewatering" BOOLEAN NOT NULL DEFAULT false,
    "plugRequired" BOOLEAN NOT NULL DEFAULT false,
    "plugUsed" BOOLEAN NOT NULL DEFAULT false,
    "cleaningMethod" "CleaningMethod" NOT NULL,
    "resultCode" "ResultCode" NOT NULL,

    CONSTRAINT "MainlineJetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LateralJetting" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "lateralId" TEXT NOT NULL,
    "passes" INTEGER NOT NULL,
    "dewatering" BOOLEAN NOT NULL DEFAULT false,
    "plugRequired" BOOLEAN NOT NULL DEFAULT false,
    "plugUsed" BOOLEAN NOT NULL DEFAULT false,
    "cleaningMethod" "CleaningMethod" NOT NULL,
    "resultCode" "ResultCode" NOT NULL,

    CONSTRAINT "LateralJetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchJetting" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "lateralId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "passes" INTEGER NOT NULL,
    "dewatering" BOOLEAN NOT NULL DEFAULT false,
    "plugRequired" BOOLEAN NOT NULL DEFAULT false,
    "plugUsed" BOOLEAN NOT NULL DEFAULT false,
    "cleaningMethod" "CleaningMethod" NOT NULL,
    "resultCode" "ResultCode" NOT NULL,

    CONSTRAINT "BranchJetting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LateralCleaning" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "lateralId" TEXT NOT NULL,
    "cleaningMethod" "CleaningMethod" NOT NULL,
    "resultCode" "ResultCode" NOT NULL,

    CONSTRAINT "LateralCleaning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchCleaning" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "lateralId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "cleaningMethod" "CleaningMethod" NOT NULL,
    "resultCode" "ResultCode" NOT NULL,

    CONSTRAINT "BranchCleaning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LateralCleanoutRequest" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "lateralId" TEXT NOT NULL,
    "lateralDepth" INTEGER NOT NULL,
    "surfaceType" "SurfaceType" NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "LateralCleanoutRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchCleanoutRequest" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "lateralId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "lateralDepth" INTEGER NOT NULL,
    "surfaceType" "SurfaceType" NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "BranchCleanoutRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LateralCleanoutInstall" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "lateralId" TEXT NOT NULL,
    "installLocation" TEXT NOT NULL,
    "depth" INTEGER,
    "materials" TEXT NOT NULL,

    CONSTRAINT "LateralCleanoutInstall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BranchCleanoutInstall" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "lateralId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "installLocation" TEXT NOT NULL,
    "depth" INTEGER,
    "materials" TEXT NOT NULL,

    CONSTRAINT "BranchCleanoutInstall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrafficControlRequest" (
    "id" INTEGER NOT NULL,
    "pipeSystem" "PipeSystem" NOT NULL,
    "accessType" "AccessPointType" NOT NULL,
    "accessId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,

    CONSTRAINT "TrafficControlRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RepairRequest" (
    "id" INTEGER NOT NULL,
    "equipmentAffected" TEXT NOT NULL,
    "description" TEXT NOT NULL,

    CONSTRAINT "RepairRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Note" (
    "id" INTEGER NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "Note_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AddressNote" (
    "id" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "text" TEXT NOT NULL,

    CONSTRAINT "AddressNote_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DraftEntry" (
    "id" SERIAL NOT NULL,
    "submissionId" INTEGER NOT NULL,
    "entryType" "EntryType" NOT NULL,
    "sortOrder" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "finalizedAsEntryId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "DraftEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EntryAudit" (
    "id" SERIAL NOT NULL,
    "entryId" INTEGER NOT NULL,
    "userId" INTEGER,
    "action" "AuditAction" NOT NULL,
    "source" "AuditSource" NOT NULL DEFAULT 'session',
    "tokenId" INTEGER,
    "changes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EntryAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Tap" (
    "id" SERIAL NOT NULL,
    "entryId" INTEGER NOT NULL,
    "submissionId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "propertyId" INTEGER NOT NULL,
    "building" TEXT,
    "lateralId" TEXT NOT NULL DEFAULT 'L1',
    "branchId" TEXT,
    "location" DOUBLE PRECISION NOT NULL,
    "obligationLevel" "TapObligationLevel",
    "branchObligationLevel" "BranchTapObligationLevel" DEFAULT 'requested',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Tap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceToken" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "keyPrefix" TEXT NOT NULL,
    "lastUsedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ServiceToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Attachment_submissionId_idx" ON "Attachment"("submissionId");

-- CreateIndex
CREATE INDEX "Attachment_entryId_createdAt_idx" ON "Attachment"("entryId", "createdAt");

-- CreateIndex
CREATE INDEX "Attachment_draftId_createdAt_idx" ON "Attachment"("draftId", "createdAt");

-- CreateIndex
CREATE INDEX "Attachment_category_idx" ON "Attachment"("category");

-- CreateIndex
CREATE INDEX "Attachment_submissionId_deletedAt_idx" ON "Attachment"("submissionId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "UploadSession_uploadId_key" ON "UploadSession"("uploadId");

-- CreateIndex
CREATE INDEX "UploadSession_expiresAt_idx" ON "UploadSession"("expiresAt");

-- CreateIndex
CREATE INDEX "UploadSession_submissionId_idx" ON "UploadSession"("submissionId");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_initials_key" ON "User"("initials");

-- CreateIndex
CREATE UNIQUE INDEX "Session_token_key" ON "Session"("token");

-- CreateIndex
CREATE INDEX "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX "Account_userId_idx" ON "Account"("userId");

-- CreateIndex
CREATE INDEX "Account_providerId_accountId_idx" ON "Account"("providerId", "accountId");

-- CreateIndex
CREATE INDEX "Verification_identifier_idx" ON "Verification"("identifier");

-- CreateIndex
CREATE UNIQUE INDEX "Truck_name_key" ON "Truck"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Client_name_key" ON "Client"("name");

-- CreateIndex
CREATE UNIQUE INDEX "Project_name_key" ON "Project"("name");

-- CreateIndex
CREATE INDEX "Project_clientId_idx" ON "Project"("clientId");

-- CreateIndex
CREATE INDEX "SentNotification_type_recipient_sentAt_idx" ON "SentNotification"("type", "recipient", "sentAt");

-- CreateIndex
CREATE INDEX "Submission_userId_date_idx" ON "Submission"("userId", "date");

-- CreateIndex
CREATE INDEX "Submission_status_idx" ON "Submission"("status");

-- CreateIndex
CREATE UNIQUE INDEX "Submission_date_userId_projectId_key" ON "Submission"("date", "userId", "projectId");

-- CreateIndex
CREATE INDEX "SubmissionAudit_submissionId_createdAt_idx" ON "SubmissionAudit"("submissionId", "createdAt");

-- CreateIndex
CREATE INDEX "SubmissionAudit_userId_idx" ON "SubmissionAudit"("userId");

-- CreateIndex
CREATE INDEX "SubmissionEntry_submissionId_sortOrder_idx" ON "SubmissionEntry"("submissionId", "sortOrder");

-- CreateIndex
CREATE INDEX "SubmissionEntry_projectId_entryType_createdAt_idx" ON "SubmissionEntry"("projectId", "entryType", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "SubmissionEntry_entryType_idx" ON "SubmissionEntry"("entryType");

-- CreateIndex
CREATE INDEX "SubmissionEntry_submissionId_deletedAt_idx" ON "SubmissionEntry"("submissionId", "deletedAt");

-- CreateIndex
CREATE INDEX "Property_projectId_idx" ON "Property"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "Property_projectId_placeId_key" ON "Property"("projectId", "placeId");

-- CreateIndex
CREATE UNIQUE INDEX "Property_projectId_streetName_houseNumber_key" ON "Property"("projectId", "streetName", "houseNumber");

-- CreateIndex
CREATE INDEX "MainlineInspection_pipeSystem_idx" ON "MainlineInspection"("pipeSystem");

-- CreateIndex
CREATE INDEX "MainlineInspection_fromType_idx" ON "MainlineInspection"("fromType");

-- CreateIndex
CREATE INDEX "MainlineInspection_toType_idx" ON "MainlineInspection"("toType");

-- CreateIndex
CREATE INDEX "MainlineInspection_direction_idx" ON "MainlineInspection"("direction");

-- CreateIndex
CREATE INDEX "MainlineInspection_resultCode_idx" ON "MainlineInspection"("resultCode");

-- CreateIndex
CREATE INDEX "MainlineInspection_qcStatus_idx" ON "MainlineInspection"("qcStatus");

-- CreateIndex
CREATE INDEX "LateralInspection_propertyId_idx" ON "LateralInspection"("propertyId");

-- CreateIndex
CREATE INDEX "LateralInspection_propertyId_lateralId_idx" ON "LateralInspection"("propertyId", "lateralId");

-- CreateIndex
CREATE INDEX "LateralInspection_pipeSystem_idx" ON "LateralInspection"("pipeSystem");

-- CreateIndex
CREATE INDEX "LateralInspection_fromType_idx" ON "LateralInspection"("fromType");

-- CreateIndex
CREATE INDEX "LateralInspection_toType_idx" ON "LateralInspection"("toType");

-- CreateIndex
CREATE INDEX "LateralInspection_direction_idx" ON "LateralInspection"("direction");

-- CreateIndex
CREATE INDEX "LateralInspection_resultCode_idx" ON "LateralInspection"("resultCode");

-- CreateIndex
CREATE INDEX "LateralInspection_qcStatus_idx" ON "LateralInspection"("qcStatus");

-- CreateIndex
CREATE INDEX "BranchInspection_propertyId_idx" ON "BranchInspection"("propertyId");

-- CreateIndex
CREATE INDEX "BranchInspection_propertyId_lateralId_branchId_idx" ON "BranchInspection"("propertyId", "lateralId", "branchId");

-- CreateIndex
CREATE INDEX "BranchInspection_pipeSystem_idx" ON "BranchInspection"("pipeSystem");

-- CreateIndex
CREATE INDEX "BranchInspection_fromType_idx" ON "BranchInspection"("fromType");

-- CreateIndex
CREATE INDEX "BranchInspection_toType_idx" ON "BranchInspection"("toType");

-- CreateIndex
CREATE INDEX "BranchInspection_direction_idx" ON "BranchInspection"("direction");

-- CreateIndex
CREATE INDEX "BranchInspection_resultCode_idx" ON "BranchInspection"("resultCode");

-- CreateIndex
CREATE INDEX "BranchInspection_qcStatus_idx" ON "BranchInspection"("qcStatus");

-- CreateIndex
CREATE INDEX "CustomerAccess_propertyId_idx" ON "CustomerAccess"("propertyId");

-- CreateIndex
CREATE INDEX "CustomerAccess_outcome_idx" ON "CustomerAccess"("outcome");

-- CreateIndex
CREATE INDEX "MainlineJettingRequest_pipeSystem_idx" ON "MainlineJettingRequest"("pipeSystem");

-- CreateIndex
CREATE INDEX "MainlineJettingRequest_fromType_idx" ON "MainlineJettingRequest"("fromType");

-- CreateIndex
CREATE INDEX "MainlineJettingRequest_toType_idx" ON "MainlineJettingRequest"("toType");

-- CreateIndex
CREATE INDEX "LateralJettingRequest_propertyId_idx" ON "LateralJettingRequest"("propertyId");

-- CreateIndex
CREATE INDEX "LateralJettingRequest_propertyId_lateralId_idx" ON "LateralJettingRequest"("propertyId", "lateralId");

-- CreateIndex
CREATE INDEX "BranchJettingRequest_propertyId_idx" ON "BranchJettingRequest"("propertyId");

-- CreateIndex
CREATE INDEX "BranchJettingRequest_propertyId_lateralId_branchId_idx" ON "BranchJettingRequest"("propertyId", "lateralId", "branchId");

-- CreateIndex
CREATE INDEX "MainlineJetting_pipeSystem_idx" ON "MainlineJetting"("pipeSystem");

-- CreateIndex
CREATE INDEX "MainlineJetting_fromType_idx" ON "MainlineJetting"("fromType");

-- CreateIndex
CREATE INDEX "MainlineJetting_toType_idx" ON "MainlineJetting"("toType");

-- CreateIndex
CREATE INDEX "MainlineJetting_cleaningMethod_idx" ON "MainlineJetting"("cleaningMethod");

-- CreateIndex
CREATE INDEX "MainlineJetting_resultCode_idx" ON "MainlineJetting"("resultCode");

-- CreateIndex
CREATE INDEX "LateralJetting_propertyId_idx" ON "LateralJetting"("propertyId");

-- CreateIndex
CREATE INDEX "LateralJetting_propertyId_lateralId_idx" ON "LateralJetting"("propertyId", "lateralId");

-- CreateIndex
CREATE INDEX "LateralJetting_cleaningMethod_idx" ON "LateralJetting"("cleaningMethod");

-- CreateIndex
CREATE INDEX "LateralJetting_resultCode_idx" ON "LateralJetting"("resultCode");

-- CreateIndex
CREATE INDEX "BranchJetting_propertyId_idx" ON "BranchJetting"("propertyId");

-- CreateIndex
CREATE INDEX "BranchJetting_propertyId_lateralId_branchId_idx" ON "BranchJetting"("propertyId", "lateralId", "branchId");

-- CreateIndex
CREATE INDEX "BranchJetting_cleaningMethod_idx" ON "BranchJetting"("cleaningMethod");

-- CreateIndex
CREATE INDEX "BranchJetting_resultCode_idx" ON "BranchJetting"("resultCode");

-- CreateIndex
CREATE INDEX "LateralCleaning_propertyId_idx" ON "LateralCleaning"("propertyId");

-- CreateIndex
CREATE INDEX "LateralCleaning_propertyId_lateralId_idx" ON "LateralCleaning"("propertyId", "lateralId");

-- CreateIndex
CREATE INDEX "LateralCleaning_cleaningMethod_idx" ON "LateralCleaning"("cleaningMethod");

-- CreateIndex
CREATE INDEX "LateralCleaning_resultCode_idx" ON "LateralCleaning"("resultCode");

-- CreateIndex
CREATE INDEX "BranchCleaning_propertyId_idx" ON "BranchCleaning"("propertyId");

-- CreateIndex
CREATE INDEX "BranchCleaning_propertyId_lateralId_branchId_idx" ON "BranchCleaning"("propertyId", "lateralId", "branchId");

-- CreateIndex
CREATE INDEX "BranchCleaning_cleaningMethod_idx" ON "BranchCleaning"("cleaningMethod");

-- CreateIndex
CREATE INDEX "BranchCleaning_resultCode_idx" ON "BranchCleaning"("resultCode");

-- CreateIndex
CREATE INDEX "LateralCleanoutRequest_propertyId_idx" ON "LateralCleanoutRequest"("propertyId");

-- CreateIndex
CREATE INDEX "LateralCleanoutRequest_propertyId_lateralId_idx" ON "LateralCleanoutRequest"("propertyId", "lateralId");

-- CreateIndex
CREATE INDEX "LateralCleanoutRequest_surfaceType_idx" ON "LateralCleanoutRequest"("surfaceType");

-- CreateIndex
CREATE INDEX "BranchCleanoutRequest_propertyId_idx" ON "BranchCleanoutRequest"("propertyId");

-- CreateIndex
CREATE INDEX "BranchCleanoutRequest_propertyId_lateralId_branchId_idx" ON "BranchCleanoutRequest"("propertyId", "lateralId", "branchId");

-- CreateIndex
CREATE INDEX "BranchCleanoutRequest_surfaceType_idx" ON "BranchCleanoutRequest"("surfaceType");

-- CreateIndex
CREATE INDEX "LateralCleanoutInstall_propertyId_idx" ON "LateralCleanoutInstall"("propertyId");

-- CreateIndex
CREATE INDEX "LateralCleanoutInstall_propertyId_lateralId_idx" ON "LateralCleanoutInstall"("propertyId", "lateralId");

-- CreateIndex
CREATE INDEX "BranchCleanoutInstall_propertyId_idx" ON "BranchCleanoutInstall"("propertyId");

-- CreateIndex
CREATE INDEX "BranchCleanoutInstall_propertyId_lateralId_branchId_idx" ON "BranchCleanoutInstall"("propertyId", "lateralId", "branchId");

-- CreateIndex
CREATE INDEX "TrafficControlRequest_pipeSystem_idx" ON "TrafficControlRequest"("pipeSystem");

-- CreateIndex
CREATE INDEX "TrafficControlRequest_accessType_idx" ON "TrafficControlRequest"("accessType");

-- CreateIndex
CREATE INDEX "AddressNote_propertyId_idx" ON "AddressNote"("propertyId");

-- CreateIndex
CREATE INDEX "DraftEntry_submissionId_idx" ON "DraftEntry"("submissionId");

-- CreateIndex
CREATE INDEX "DraftEntry_entryType_idx" ON "DraftEntry"("entryType");

-- CreateIndex
CREATE INDEX "DraftEntry_finalizedAsEntryId_idx" ON "DraftEntry"("finalizedAsEntryId");

-- CreateIndex
CREATE INDEX "DraftEntry_submissionId_removedAt_idx" ON "DraftEntry"("submissionId", "removedAt");

-- CreateIndex
CREATE INDEX "EntryAudit_entryId_createdAt_idx" ON "EntryAudit"("entryId", "createdAt");

-- CreateIndex
CREATE INDEX "Tap_projectId_idx" ON "Tap"("projectId");

-- CreateIndex
CREATE INDEX "Tap_propertyId_lateralId_idx" ON "Tap"("propertyId", "lateralId");

-- CreateIndex
CREATE INDEX "Tap_propertyId_lateralId_branchId_idx" ON "Tap"("propertyId", "lateralId", "branchId");

-- CreateIndex
CREATE INDEX "Tap_entryId_idx" ON "Tap"("entryId");

-- CreateIndex
CREATE INDEX "Tap_submissionId_idx" ON "Tap"("submissionId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceToken_keyHash_key" ON "ServiceToken"("keyHash");

-- CreateIndex
CREATE INDEX "ServiceToken_keyPrefix_idx" ON "ServiceToken"("keyPrefix");

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "DraftEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImageMetadata" ADD CONSTRAINT "ImageMetadata_attachmentId_fkey" FOREIGN KEY ("attachmentId") REFERENCES "Attachment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PdfMetadata" ADD CONSTRAINT "PdfMetadata_attachmentId_fkey" FOREIGN KEY ("attachmentId") REFERENCES "Attachment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoMetadata" ADD CONSTRAINT "VideoMetadata_attachmentId_fkey" FOREIGN KEY ("attachmentId") REFERENCES "Attachment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UploadSession" ADD CONSTRAINT "UploadSession_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UploadSession" ADD CONSTRAINT "UploadSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_truckId_fkey" FOREIGN KEY ("truckId") REFERENCES "Truck"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_truckId_fkey" FOREIGN KEY ("truckId") REFERENCES "Truck"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Submission" ADD CONSTRAINT "Submission_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionAudit" ADD CONSTRAINT "SubmissionAudit_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionAudit" ADD CONSTRAINT "SubmissionAudit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionAudit" ADD CONSTRAINT "SubmissionAudit_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "ServiceToken"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionEntry" ADD CONSTRAINT "SubmissionEntry_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubmissionEntry" ADD CONSTRAINT "SubmissionEntry_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Property" ADD CONSTRAINT "Property_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MainlineInspection" ADD CONSTRAINT "MainlineInspection_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MainlineInspection" ADD CONSTRAINT "MainlineInspection_videoReceivedBy_fkey" FOREIGN KEY ("videoReceivedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MainlineInspection" ADD CONSTRAINT "MainlineInspection_mapUpdatedBy_fkey" FOREIGN KEY ("mapUpdatedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralInspection" ADD CONSTRAINT "LateralInspection_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralInspection" ADD CONSTRAINT "LateralInspection_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralInspection" ADD CONSTRAINT "LateralInspection_videoReceivedBy_fkey" FOREIGN KEY ("videoReceivedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralInspection" ADD CONSTRAINT "LateralInspection_mapUpdatedBy_fkey" FOREIGN KEY ("mapUpdatedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchInspection" ADD CONSTRAINT "BranchInspection_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchInspection" ADD CONSTRAINT "BranchInspection_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchInspection" ADD CONSTRAINT "BranchInspection_videoReceivedBy_fkey" FOREIGN KEY ("videoReceivedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchInspection" ADD CONSTRAINT "BranchInspection_mapUpdatedBy_fkey" FOREIGN KEY ("mapUpdatedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerAccess" ADD CONSTRAINT "CustomerAccess_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerAccess" ADD CONSTRAINT "CustomerAccess_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MainlineJettingRequest" ADD CONSTRAINT "MainlineJettingRequest_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralJettingRequest" ADD CONSTRAINT "LateralJettingRequest_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralJettingRequest" ADD CONSTRAINT "LateralJettingRequest_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchJettingRequest" ADD CONSTRAINT "BranchJettingRequest_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchJettingRequest" ADD CONSTRAINT "BranchJettingRequest_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MainlineJetting" ADD CONSTRAINT "MainlineJetting_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralJetting" ADD CONSTRAINT "LateralJetting_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralJetting" ADD CONSTRAINT "LateralJetting_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchJetting" ADD CONSTRAINT "BranchJetting_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchJetting" ADD CONSTRAINT "BranchJetting_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralCleaning" ADD CONSTRAINT "LateralCleaning_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralCleaning" ADD CONSTRAINT "LateralCleaning_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchCleaning" ADD CONSTRAINT "BranchCleaning_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchCleaning" ADD CONSTRAINT "BranchCleaning_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralCleanoutRequest" ADD CONSTRAINT "LateralCleanoutRequest_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralCleanoutRequest" ADD CONSTRAINT "LateralCleanoutRequest_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchCleanoutRequest" ADD CONSTRAINT "BranchCleanoutRequest_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchCleanoutRequest" ADD CONSTRAINT "BranchCleanoutRequest_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralCleanoutInstall" ADD CONSTRAINT "LateralCleanoutInstall_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LateralCleanoutInstall" ADD CONSTRAINT "LateralCleanoutInstall_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchCleanoutInstall" ADD CONSTRAINT "BranchCleanoutInstall_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BranchCleanoutInstall" ADD CONSTRAINT "BranchCleanoutInstall_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrafficControlRequest" ADD CONSTRAINT "TrafficControlRequest_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RepairRequest" ADD CONSTRAINT "RepairRequest_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Note" ADD CONSTRAINT "Note_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AddressNote" ADD CONSTRAINT "AddressNote_id_fkey" FOREIGN KEY ("id") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AddressNote" ADD CONSTRAINT "AddressNote_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DraftEntry" ADD CONSTRAINT "DraftEntry_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DraftEntry" ADD CONSTRAINT "DraftEntry_finalizedAsEntryId_fkey" FOREIGN KEY ("finalizedAsEntryId") REFERENCES "SubmissionEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntryAudit" ADD CONSTRAINT "EntryAudit_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntryAudit" ADD CONSTRAINT "EntryAudit_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EntryAudit" ADD CONSTRAINT "EntryAudit_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "ServiceToken"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tap" ADD CONSTRAINT "Tap_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "SubmissionEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tap" ADD CONSTRAINT "Tap_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "Submission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tap" ADD CONSTRAINT "Tap_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Tap" ADD CONSTRAINT "Tap_propertyId_fkey" FOREIGN KEY ("propertyId") REFERENCES "Property"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

