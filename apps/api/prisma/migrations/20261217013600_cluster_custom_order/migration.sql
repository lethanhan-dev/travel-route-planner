-- AlterTable
ALTER TABLE "cluster_meta" ALTER COLUMN "customName" SET DEFAULT '';

-- AlterTable
ALTER TABLE "cluster_meta" ADD COLUMN "customOrder" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
