-- Mama Care ID: unique across facilities. Existing rows get one from the same 8-hex-digit format
-- the server generates (MC-XXXX-XXXX), then the column becomes NOT NULL and unique.
ALTER TABLE "mother" ADD COLUMN "care_id" TEXT;

UPDATE "mother"
SET "care_id" = 'MC-' || UPPER(SUBSTRING(h FROM 1 FOR 4)) || '-' || UPPER(SUBSTRING(h FROM 5 FOR 4))
FROM (SELECT id AS mid, md5(id::text || clock_timestamp()::text) AS h FROM "mother") AS g
WHERE "mother".id = g.mid;

ALTER TABLE "mother" ALTER COLUMN "care_id" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "mother_care_id_key" ON "mother"("care_id");

-- CreateIndex
CREATE INDEX "mother_national_id_idx" ON "mother"("national_id");
