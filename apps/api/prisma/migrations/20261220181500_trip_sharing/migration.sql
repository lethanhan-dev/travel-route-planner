-- AlterTable
ALTER TABLE "trips" ADD COLUMN     "shareToken" VARCHAR(32),
ADD COLUMN     "sharedAt" TIMESTAMPTZ(3);

-- CreateIndex
CREATE UNIQUE INDEX "trips_shareToken_key" ON "trips"("shareToken");
