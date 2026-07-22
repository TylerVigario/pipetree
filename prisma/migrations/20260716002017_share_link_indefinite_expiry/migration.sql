-- AlterTable
-- Accepted migrate→restart window (seconds, per docs/deployment.md):
-- old code reading a NULL expiresAt treats the link as expired (404)
-- and its list serializer 500s until restart — brief availability
-- blip on share links only, no data risk. Loosening the constraint is
-- the fix itself: links are indefinite unless explicitly time-boxed.
-- squawk-ignore ban-drop-not-null
ALTER TABLE "ShareLink" ALTER COLUMN "expiresAt" DROP NOT NULL;

-- One-shot data migration: links minted under the mandatory-365 era
-- become indefinite — the design the mint should have had (indefinite
-- unless the minter explicitly chose an expiry). Revocation remains
-- the lifecycle for all of them.
UPDATE "ShareLink" SET "expiresAt" = NULL WHERE "expiresAt" IS NOT NULL;
