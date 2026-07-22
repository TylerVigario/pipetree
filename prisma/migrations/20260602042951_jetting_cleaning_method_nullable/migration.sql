-- AlterTable
ALTER TABLE "BranchJetting" ALTER COLUMN "cleaningMethod" DROP NOT NULL;

-- AlterTable
ALTER TABLE "LateralJetting" ALTER COLUMN "cleaningMethod" DROP NOT NULL;

-- AlterTable
ALTER TABLE "MainlineJetting" ALTER COLUMN "cleaningMethod" DROP NOT NULL;
