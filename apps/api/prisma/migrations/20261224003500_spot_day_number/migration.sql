-- AlterTable
ALTER TABLE "spots" ADD COLUMN "dayNumber" INTEGER;

-- CreateIndex
CREATE INDEX "spots_tripId_dayNumber_idx" ON "spots"("tripId", "dayNumber");
