-- AlterTable
ALTER TABLE "BranchJettingRequest" ADD COLUMN     "dewatering" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "plugRequired" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "LateralJettingRequest" ADD COLUMN     "dewatering" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "plugRequired" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "MainlineJettingRequest" ADD COLUMN     "dewatering" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "plugRequired" BOOLEAN NOT NULL DEFAULT false;
