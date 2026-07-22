-- Convert every instant DateTime column to TIMESTAMPTZ(6) (squawk
-- prefer-timestamp-tz). A `timestamp` (no tz) drops the UTC offset, so a
-- direct DB reader can't tell whether a stored value is UTC or local. Prisma
-- already round-trips these as UTC instants, so the wire/app behavior is
-- unchanged; this makes the storage type honest and unambiguous.
--
-- `USING "col" AT TIME ZONE 'UTC'` is the TZ-independent conversion: it reads
-- each existing `timestamp` as UTC (which is what Prisma wrote) and stores the
-- corresponding instant. Without the explicit UTC, ALTER would interpret the
-- value in the session TimeZone and shift the instant.
--
-- Excluded: `Submission.date` (a calendar day, not an instant — becomes
-- @db.Date in the wire-format work) and `CustomerAccess.attemptTime`
-- (already @db.Time, a time-of-day).
ALTER TABLE "Account" ALTER COLUMN "accessTokenExpiresAt" TYPE TIMESTAMPTZ(6) USING "accessTokenExpiresAt" AT TIME ZONE 'UTC';
ALTER TABLE "Account" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "Account" ALTER COLUMN "refreshTokenExpiresAt" TYPE TIMESTAMPTZ(6) USING "refreshTokenExpiresAt" AT TIME ZONE 'UTC';
ALTER TABLE "Account" ALTER COLUMN "updatedAt" TYPE TIMESTAMPTZ(6) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "Attachment" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "BranchInspection" ALTER COLUMN "mapUpdatedAt" TYPE TIMESTAMPTZ(6) USING "mapUpdatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "BranchInspection" ALTER COLUMN "videoReceivedAt" TYPE TIMESTAMPTZ(6) USING "videoReceivedAt" AT TIME ZONE 'UTC';
ALTER TABLE "BranchTap" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "Client" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "CustomerAccess" ALTER COLUMN "scheduledReturn" TYPE TIMESTAMPTZ(6) USING "scheduledReturn" AT TIME ZONE 'UTC';
ALTER TABLE "DraftEntry" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "DraftEntry" ALTER COLUMN "removedAt" TYPE TIMESTAMPTZ(6) USING "removedAt" AT TIME ZONE 'UTC';
ALTER TABLE "DraftEntry" ALTER COLUMN "updatedAt" TYPE TIMESTAMPTZ(6) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "Event" ALTER COLUMN "recordedAt" TYPE TIMESTAMPTZ(6) USING "recordedAt" AT TIME ZONE 'UTC';
ALTER TABLE "ImageMetadata" ALTER COLUMN "capturedAt" TYPE TIMESTAMPTZ(6) USING "capturedAt" AT TIME ZONE 'UTC';
ALTER TABLE "LateralInspection" ALTER COLUMN "mapUpdatedAt" TYPE TIMESTAMPTZ(6) USING "mapUpdatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "LateralInspection" ALTER COLUMN "videoReceivedAt" TYPE TIMESTAMPTZ(6) USING "videoReceivedAt" AT TIME ZONE 'UTC';
ALTER TABLE "MainlineInspection" ALTER COLUMN "mapUpdatedAt" TYPE TIMESTAMPTZ(6) USING "mapUpdatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "MainlineInspection" ALTER COLUMN "videoReceivedAt" TYPE TIMESTAMPTZ(6) USING "videoReceivedAt" AT TIME ZONE 'UTC';
ALTER TABLE "MainlineTap" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "Project" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "Project" ALTER COLUMN "updatedAt" TYPE TIMESTAMPTZ(6) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "Property" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "Property" ALTER COLUMN "updatedAt" TYPE TIMESTAMPTZ(6) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "SentNotification" ALTER COLUMN "sentAt" TYPE TIMESTAMPTZ(6) USING "sentAt" AT TIME ZONE 'UTC';
ALTER TABLE "ServiceToken" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "ServiceToken" ALTER COLUMN "expiresAt" TYPE TIMESTAMPTZ(6) USING "expiresAt" AT TIME ZONE 'UTC';
ALTER TABLE "ServiceToken" ALTER COLUMN "lastUsedAt" TYPE TIMESTAMPTZ(6) USING "lastUsedAt" AT TIME ZONE 'UTC';
ALTER TABLE "Session" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "Session" ALTER COLUMN "expiresAt" TYPE TIMESTAMPTZ(6) USING "expiresAt" AT TIME ZONE 'UTC';
ALTER TABLE "Session" ALTER COLUMN "updatedAt" TYPE TIMESTAMPTZ(6) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "Settings" ALTER COLUMN "updatedAt" TYPE TIMESTAMPTZ(6) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "Submission" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "Submission" ALTER COLUMN "submittedAt" TYPE TIMESTAMPTZ(6) USING "submittedAt" AT TIME ZONE 'UTC';
ALTER TABLE "Submission" ALTER COLUMN "updatedAt" TYPE TIMESTAMPTZ(6) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "SubmissionCollaborator" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "SubmissionEntry" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "SubmissionEntry" ALTER COLUMN "updatedAt" TYPE TIMESTAMPTZ(6) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "Truck" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "Truck" ALTER COLUMN "updatedAt" TYPE TIMESTAMPTZ(6) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "UploadSession" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "UploadSession" ALTER COLUMN "expiresAt" TYPE TIMESTAMPTZ(6) USING "expiresAt" AT TIME ZONE 'UTC';
ALTER TABLE "User" ALTER COLUMN "banExpires" TYPE TIMESTAMPTZ(6) USING "banExpires" AT TIME ZONE 'UTC';
ALTER TABLE "User" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "User" ALTER COLUMN "onboardedAt" TYPE TIMESTAMPTZ(6) USING "onboardedAt" AT TIME ZONE 'UTC';
ALTER TABLE "User" ALTER COLUMN "updatedAt" TYPE TIMESTAMPTZ(6) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "Verification" ALTER COLUMN "createdAt" TYPE TIMESTAMPTZ(6) USING "createdAt" AT TIME ZONE 'UTC';
ALTER TABLE "Verification" ALTER COLUMN "expiresAt" TYPE TIMESTAMPTZ(6) USING "expiresAt" AT TIME ZONE 'UTC';
ALTER TABLE "Verification" ALTER COLUMN "updatedAt" TYPE TIMESTAMPTZ(6) USING "updatedAt" AT TIME ZONE 'UTC';
ALTER TABLE "VideoMetadata" ALTER COLUMN "capturedAt" TYPE TIMESTAMPTZ(6) USING "capturedAt" AT TIME ZONE 'UTC';
