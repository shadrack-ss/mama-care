-- AlterEnum
ALTER TYPE "ConsentPurpose" ADD VALUE 'POSTNATAL_FOLLOW_UP';

-- AlterTable
ALTER TABLE "app_user" ADD COLUMN     "last_active_at" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'ACTIVE';

-- AlterTable: human mother code per facility (decision O4). Existing rows are backfilled first.
ALTER TABLE "mother" ADD COLUMN     "blood_group" TEXT,
ADD COLUMN     "code" TEXT;
UPDATE "mother" m SET "code" = 'M-' || LPAD(n.rn::text, 4, '0')
FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY facility_id ORDER BY server_received_at, id) AS rn FROM "mother") n
WHERE m.id = n.id;
ALTER TABLE "mother" ALTER COLUMN "code" SET NOT NULL;

-- AlterTable
ALTER TABLE "risk_flag" ADD COLUMN     "message" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "resolved_at" TIMESTAMP(3),
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'OPEN';

-- AlterTable
-- Existing referrals predate these columns: reason becomes empty, created_by the nil UUID.
ALTER TABLE "referral" ADD COLUMN     "chain" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "created_by" UUID NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
ADD COLUMN     "reason" TEXT NOT NULL DEFAULT '';
ALTER TABLE "referral" ALTER COLUMN "created_by" DROP DEFAULT, ALTER COLUMN "reason" DROP DEFAULT;

-- AlterTable
ALTER TABLE "notification" ADD COLUMN     "body" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "mother_id" UUID,
ADD COLUMN     "recipient_label" TEXT NOT NULL DEFAULT 'Receiving desk';

-- CreateTable
CREATE TABLE "escalation_chain" (
    "facility_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "config" JSONB NOT NULL,
    "updated_by" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "escalation_chain_pkey" PRIMARY KEY ("facility_id","type")
);

-- CreateIndex
CREATE UNIQUE INDEX "mother_facility_id_code_key" ON "mother"("facility_id", "code");

-- CreateIndex
CREATE INDEX "notification_mother_id_idx" ON "notification"("mother_id");

-- AddForeignKey
ALTER TABLE "escalation_chain" ADD CONSTRAINT "escalation_chain_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

