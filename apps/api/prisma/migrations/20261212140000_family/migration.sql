-- CreateTable
CREATE TABLE "family_code" (
    "phone_key" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "family_code_pkey" PRIMARY KEY ("phone_key")
);

-- CreateTable
CREATE TABLE "family_sharing" (
    "mother_id" UUID NOT NULL,
    "referral" BOOLEAN NOT NULL,
    "facility" BOOLEAN NOT NULL,
    "urgency" BOOLEAN NOT NULL,
    "instructions" BOOLEAN NOT NULL,
    "reminders" BOOLEAN NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "family_sharing_pkey" PRIMARY KEY ("mother_id")
);

-- CreateTable
CREATE TABLE "self_report" (
    "id" UUID NOT NULL,
    "mother_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "recovery" JSONB NOT NULL DEFAULT '[]',
    "answers" JSONB NOT NULL DEFAULT '[]',
    "symptoms" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT,
    "told" JSONB NOT NULL DEFAULT '[]',
    "client_time" TIMESTAMP(3) NOT NULL,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "idem_key" TEXT NOT NULL,

    CONSTRAINT "self_report_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "self_report_idem_key_key" ON "self_report"("idem_key");

-- CreateIndex
CREATE INDEX "self_report_mother_id_server_received_at_idx" ON "self_report"("mother_id", "server_received_at");

