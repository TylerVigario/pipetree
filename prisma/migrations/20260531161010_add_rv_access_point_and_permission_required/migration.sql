-- AlterEnum
ALTER TYPE "AccessPointType" ADD VALUE 'RV';

-- AlterTable
ALTER TABLE "BranchInspection" ADD COLUMN     "permissionRequired" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "LateralInspection" ADD COLUMN     "permissionRequired" BOOLEAN NOT NULL DEFAULT false;
