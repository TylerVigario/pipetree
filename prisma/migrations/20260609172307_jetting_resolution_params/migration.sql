-- CreateEnum
CREATE TYPE "NozzleHead" AS ENUM ('flusher', 'penetrator', 'chisel', 'rotary', 'root_cutter', 'bottom_cleaner');

-- AlterTable
ALTER TABLE "BranchJetting" ADD COLUMN     "flowGpm" INTEGER,
ADD COLUMN     "nozzleHead" "NozzleHead",
ADD COLUMN     "pressurePsi" INTEGER;

-- AlterTable
ALTER TABLE "LateralJetting" ADD COLUMN     "flowGpm" INTEGER,
ADD COLUMN     "nozzleHead" "NozzleHead",
ADD COLUMN     "pressurePsi" INTEGER;

-- AlterTable
ALTER TABLE "MainlineJetting" ADD COLUMN     "flowGpm" INTEGER,
ADD COLUMN     "nozzleHead" "NozzleHead",
ADD COLUMN     "pressurePsi" INTEGER;
