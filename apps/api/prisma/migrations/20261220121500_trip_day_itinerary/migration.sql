-- Add optional trip start date and cluster schedule fields
ALTER TABLE "trips" ADD COLUMN "startDate" VARCHAR(10);

ALTER TABLE "cluster_meta"
  ADD COLUMN "dayNumber" INTEGER,
  ADD COLUMN "startTime" VARCHAR(5);

ALTER TABLE "cluster_meta"
  ADD CONSTRAINT "cluster_meta_day_number_range"
  CHECK ("dayNumber" IS NULL OR ("dayNumber" >= 1 AND "dayNumber" <= 30));
