-- CreateEnum
CREATE TYPE "FacilityLevel" AS ENUM ('HC_II', 'HC_III', 'HC_IV', 'GENERAL_HOSPITAL', 'RRH');

-- CreateEnum
CREATE TYPE "EpisodeStatus" AS ENUM ('ACTIVE', 'DELIVERED', 'CLOSED_LOSS', 'CLOSED');

-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('NONE', 'ELEVATED', 'HIGH');

-- CreateEnum
CREATE TYPE "ContactType" AS ENUM ('ANC', 'PNC');

-- CreateEnum
CREATE TYPE "ResultStatus" AS ENUM ('RECORDED', 'PENDING', 'NOT_PERFORMED');

-- CreateEnum
CREATE TYPE "DeliveryMode" AS ENUM ('SVD', 'ASSISTED', 'CAESAREAN', 'LOSS');

-- CreateEnum
CREATE TYPE "Urgency" AS ENUM ('ROUTINE', 'URGENT', 'EMERGENCY');

-- CreateEnum
CREATE TYPE "ReferralState" AS ENUM ('CREATED', 'QUEUED', 'DISPATCHED', 'DELIVERED', 'ESCALATING', 'ACKNOWLEDGED', 'ARRIVED', 'CLOSED', 'CLOSED_NOT_ARRIVED', 'CLOSED_UNACKNOWLEDGED');

-- CreateEnum
CREATE TYPE "ConsentPurpose" AS ENUM ('STORE_DATA', 'SMS_MOTHER', 'SMS_KIN');

-- CreateEnum
CREATE TYPE "Channel" AS ENUM ('PUSH', 'SMS');

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('NURSING', 'CLINICAL', 'ADMIN');

-- CreateTable
CREATE TABLE "facility" (
    "id" UUID NOT NULL,
    "moh_facility_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "level" "FacilityLevel" NOT NULL,
    "escalation_chain" JSONB NOT NULL DEFAULT '[]',
    "last_sync_at" TIMESTAMP(3),

    CONSTRAINT "facility_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "app_user" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "password_hash" TEXT NOT NULL,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "app_user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_facility_role" (
    "user_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "role" "Role" NOT NULL,

    CONSTRAINT "user_facility_role_pkey" PRIMARY KEY ("user_id","facility_id","role")
);

-- CreateTable
CREATE TABLE "device" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "approved_by" UUID,
    "push_subscription" JSONB,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "device_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mother" (
    "id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "national_id" TEXT,
    "ug_number" TEXT,
    "anc_card_no" TEXT,
    "name" TEXT NOT NULL,
    "date_of_birth" DATE,
    "estimated_age" INTEGER,
    "village" TEXT NOT NULL,
    "phone" TEXT,
    "language_code" TEXT NOT NULL,
    "duplicate_of_id" UUID,
    "client_time" TIMESTAMP(3) NOT NULL,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "device_id" UUID,
    "sync_seq" BIGSERIAL NOT NULL,
    "idem_key" TEXT NOT NULL,

    CONSTRAINT "mother_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "next_of_kin" (
    "id" UUID NOT NULL,
    "mother_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "relationship" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "language_code" TEXT NOT NULL,
    "client_time" TIMESTAMP(3) NOT NULL,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "device_id" UUID,
    "sync_seq" BIGSERIAL NOT NULL,
    "idem_key" TEXT NOT NULL,

    CONSTRAINT "next_of_kin_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "consent" (
    "id" UUID NOT NULL,
    "mother_id" UUID NOT NULL,
    "next_of_kin_id" UUID,
    "facility_id" UUID NOT NULL,
    "purpose" "ConsentPurpose" NOT NULL,
    "granted" BOOLEAN NOT NULL,
    "granted_at" TIMESTAMP(3) NOT NULL,
    "granted_by" UUID NOT NULL,
    "consenting_party" TEXT NOT NULL DEFAULT 'MOTHER',
    "revoked_at" TIMESTAMP(3),
    "client_time" TIMESTAMP(3) NOT NULL,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sync_seq" BIGSERIAL NOT NULL,
    "idem_key" TEXT NOT NULL,

    CONSTRAINT "consent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pregnancy_episode" (
    "id" UUID NOT NULL,
    "mother_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "edd" DATE NOT NULL,
    "gravida" INTEGER NOT NULL,
    "para" INTEGER NOT NULL,
    "obstetric_history" JSONB NOT NULL,
    "risk_level" "RiskLevel" NOT NULL DEFAULT 'NONE',
    "status" "EpisodeStatus" NOT NULL DEFAULT 'ACTIVE',
    "client_time" TIMESTAMP(3) NOT NULL,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "device_id" UUID,
    "sync_seq" BIGSERIAL NOT NULL,
    "idem_key" TEXT NOT NULL,

    CONSTRAINT "pregnancy_episode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact" (
    "id" UUID NOT NULL,
    "episode_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "type" "ContactType" NOT NULL,
    "scheduled_at" TIMESTAMP(3) NOT NULL,
    "completed_at" TIMESTAMP(3),
    "kin_attended" BOOLEAN NOT NULL DEFAULT false,
    "client_time" TIMESTAMP(3) NOT NULL,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "device_id" UUID,
    "sync_seq" BIGSERIAL NOT NULL,
    "idem_key" TEXT NOT NULL,

    CONSTRAINT "contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "observation" (
    "id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "value" TEXT,
    "unit" TEXT,
    "result_status" "ResultStatus" NOT NULL,
    "recorded_by" UUID NOT NULL,
    "superseded_by" UUID,
    "client_time" TIMESTAMP(3) NOT NULL,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "device_id" UUID,
    "sync_seq" BIGSERIAL NOT NULL,
    "idem_key" TEXT NOT NULL,

    CONSTRAINT "observation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "screening" (
    "id" UUID NOT NULL,
    "contact_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "instrument" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "responses_enc" BYTEA NOT NULL,
    "score" INTEGER NOT NULL,
    "threshold_crossed" BOOLEAN NOT NULL,
    "client_time" TIMESTAMP(3) NOT NULL,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "device_id" UUID,
    "sync_seq" BIGSERIAL NOT NULL,
    "idem_key" TEXT NOT NULL,

    CONSTRAINT "screening_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "risk_flag" (
    "id" UUID NOT NULL,
    "episode_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "rule_code" TEXT NOT NULL,
    "rule_version" TEXT NOT NULL,
    "severity" "RiskLevel" NOT NULL,
    "kind" TEXT NOT NULL,
    "evidence" JSONB NOT NULL,
    "raised_at" TIMESTAMP(3) NOT NULL,
    "shown_to" TEXT[],
    "acknowledged_by" UUID,
    "acknowledged_at" TIMESTAMP(3),
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sync_seq" BIGSERIAL NOT NULL,
    "idem_key" TEXT NOT NULL,

    CONSTRAINT "risk_flag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery" (
    "id" UUID NOT NULL,
    "episode_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "mode" "DeliveryMode" NOT NULL,
    "blood_loss_ml" INTEGER,
    "place" TEXT NOT NULL,
    "attendant_id" UUID NOT NULL,
    "delivered_at" TIMESTAMP(3) NOT NULL,
    "complications" JSONB NOT NULL DEFAULT '[]',
    "client_time" TIMESTAMP(3) NOT NULL,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "device_id" UUID,
    "sync_seq" BIGSERIAL NOT NULL,
    "idem_key" TEXT NOT NULL,

    CONSTRAINT "delivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "newborn" (
    "id" UUID NOT NULL,
    "delivery_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "sex" TEXT NOT NULL,
    "birth_weight_g" INTEGER,
    "outcome" TEXT NOT NULL,
    "client_time" TIMESTAMP(3) NOT NULL,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sync_seq" BIGSERIAL NOT NULL,
    "idem_key" TEXT NOT NULL,

    CONSTRAINT "newborn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral" (
    "id" UUID NOT NULL,
    "episode_id" UUID NOT NULL,
    "from_facility_id" UUID NOT NULL,
    "to_facility_id" UUID NOT NULL,
    "urgency" "Urgency" NOT NULL,
    "state" "ReferralState" NOT NULL DEFAULT 'CREATED',
    "reference_code" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL,
    "dispatched_at" TIMESTAMP(3),
    "acknowledged_at" TIMESTAMP(3),
    "acknowledged_by" UUID,
    "closed_at" TIMESTAMP(3),
    "closed_by" UUID,
    "closure_reason" TEXT,
    "server_received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sync_seq" BIGSERIAL NOT NULL,
    "idem_key" TEXT NOT NULL,

    CONSTRAINT "referral_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "referral_payload" (
    "id" UUID NOT NULL,
    "referral_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "payload_type" TEXT NOT NULL,
    "schema_version" INTEGER NOT NULL,
    "body_enc" BYTEA NOT NULL,

    CONSTRAINT "referral_payload_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "escalation_step" (
    "id" UUID NOT NULL,
    "referral_id" UUID NOT NULL,
    "level" INTEGER NOT NULL,
    "cycle" INTEGER NOT NULL DEFAULT 1,
    "due_at" TIMESTAMP(3) NOT NULL,
    "fired_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),

    CONSTRAINT "escalation_step_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification" (
    "id" UUID NOT NULL,
    "referral_id" UUID,
    "facility_id" UUID NOT NULL,
    "channel" "Channel" NOT NULL,
    "recipient" TEXT NOT NULL,
    "template_code" TEXT NOT NULL,
    "template_version" INTEGER NOT NULL,
    "idem_key" TEXT NOT NULL,
    "delivery_status" TEXT NOT NULL DEFAULT 'QUEUED',
    "suppressed_reason" TEXT,
    "sent_at" TIMESTAMP(3),
    "delivered_at" TIMESTAMP(3),
    "acknowledged_at" TIMESTAMP(3),

    CONSTRAINT "notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_entry" (
    "id" BIGSERIAL NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_id" UUID,
    "device_id" UUID,
    "facility_id" UUID,
    "action" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entity_id" TEXT,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "prev_hash" TEXT NOT NULL,
    "hash" TEXT NOT NULL,

    CONSTRAINT "audit_entry_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "facility_moh_facility_code_key" ON "facility"("moh_facility_code");

-- CreateIndex
CREATE UNIQUE INDEX "app_user_phone_key" ON "app_user"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "mother_idem_key_key" ON "mother"("idem_key");

-- CreateIndex
CREATE INDEX "mother_facility_id_sync_seq_idx" ON "mother"("facility_id", "sync_seq");

-- CreateIndex
CREATE INDEX "mother_facility_id_name_village_idx" ON "mother"("facility_id", "name", "village");

-- CreateIndex
CREATE UNIQUE INDEX "next_of_kin_idem_key_key" ON "next_of_kin"("idem_key");

-- CreateIndex
CREATE INDEX "next_of_kin_facility_id_sync_seq_idx" ON "next_of_kin"("facility_id", "sync_seq");

-- CreateIndex
CREATE UNIQUE INDEX "consent_idem_key_key" ON "consent"("idem_key");

-- CreateIndex
CREATE INDEX "consent_facility_id_sync_seq_idx" ON "consent"("facility_id", "sync_seq");

-- CreateIndex
CREATE UNIQUE INDEX "pregnancy_episode_idem_key_key" ON "pregnancy_episode"("idem_key");

-- CreateIndex
CREATE INDEX "pregnancy_episode_facility_id_sync_seq_idx" ON "pregnancy_episode"("facility_id", "sync_seq");

-- CreateIndex
CREATE UNIQUE INDEX "contact_idem_key_key" ON "contact"("idem_key");

-- CreateIndex
CREATE INDEX "contact_facility_id_sync_seq_idx" ON "contact"("facility_id", "sync_seq");

-- CreateIndex
CREATE INDEX "contact_episode_id_scheduled_at_idx" ON "contact"("episode_id", "scheduled_at");

-- CreateIndex
CREATE UNIQUE INDEX "observation_idem_key_key" ON "observation"("idem_key");

-- CreateIndex
CREATE INDEX "observation_facility_id_sync_seq_idx" ON "observation"("facility_id", "sync_seq");

-- CreateIndex
CREATE UNIQUE INDEX "screening_idem_key_key" ON "screening"("idem_key");

-- CreateIndex
CREATE INDEX "screening_facility_id_sync_seq_idx" ON "screening"("facility_id", "sync_seq");

-- CreateIndex
CREATE UNIQUE INDEX "risk_flag_idem_key_key" ON "risk_flag"("idem_key");

-- CreateIndex
CREATE INDEX "risk_flag_facility_id_sync_seq_idx" ON "risk_flag"("facility_id", "sync_seq");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_episode_id_key" ON "delivery"("episode_id");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_idem_key_key" ON "delivery"("idem_key");

-- CreateIndex
CREATE INDEX "delivery_facility_id_sync_seq_idx" ON "delivery"("facility_id", "sync_seq");

-- CreateIndex
CREATE UNIQUE INDEX "newborn_idem_key_key" ON "newborn"("idem_key");

-- CreateIndex
CREATE INDEX "newborn_facility_id_sync_seq_idx" ON "newborn"("facility_id", "sync_seq");

-- CreateIndex
CREATE UNIQUE INDEX "referral_reference_code_key" ON "referral"("reference_code");

-- CreateIndex
CREATE UNIQUE INDEX "referral_idem_key_key" ON "referral"("idem_key");

-- CreateIndex
CREATE INDEX "referral_to_facility_id_state_idx" ON "referral"("to_facility_id", "state");

-- CreateIndex
CREATE INDEX "referral_from_facility_id_sync_seq_idx" ON "referral"("from_facility_id", "sync_seq");

-- CreateIndex
CREATE UNIQUE INDEX "referral_payload_referral_id_key" ON "referral_payload"("referral_id");

-- CreateIndex
CREATE INDEX "escalation_step_due_at_idx" ON "escalation_step"("due_at");

-- CreateIndex
CREATE UNIQUE INDEX "escalation_step_referral_id_cycle_level_key" ON "escalation_step"("referral_id", "cycle", "level");

-- CreateIndex
CREATE UNIQUE INDEX "notification_idem_key_key" ON "notification"("idem_key");

-- CreateIndex
CREATE INDEX "notification_facility_id_delivery_status_idx" ON "notification"("facility_id", "delivery_status");

-- CreateIndex
CREATE INDEX "audit_entry_entity_entity_id_idx" ON "audit_entry"("entity", "entity_id");

-- AddForeignKey
ALTER TABLE "user_facility_role" ADD CONSTRAINT "user_facility_role_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_facility_role" ADD CONSTRAINT "user_facility_role_facility_id_fkey" FOREIGN KEY ("facility_id") REFERENCES "facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device" ADD CONSTRAINT "device_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "next_of_kin" ADD CONSTRAINT "next_of_kin_mother_id_fkey" FOREIGN KEY ("mother_id") REFERENCES "mother"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent" ADD CONSTRAINT "consent_mother_id_fkey" FOREIGN KEY ("mother_id") REFERENCES "mother"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consent" ADD CONSTRAINT "consent_next_of_kin_id_fkey" FOREIGN KEY ("next_of_kin_id") REFERENCES "next_of_kin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pregnancy_episode" ADD CONSTRAINT "pregnancy_episode_mother_id_fkey" FOREIGN KEY ("mother_id") REFERENCES "mother"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact" ADD CONSTRAINT "contact_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "pregnancy_episode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "observation" ADD CONSTRAINT "observation_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "screening" ADD CONSTRAINT "screening_contact_id_fkey" FOREIGN KEY ("contact_id") REFERENCES "contact"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "risk_flag" ADD CONSTRAINT "risk_flag_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "pregnancy_episode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery" ADD CONSTRAINT "delivery_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "pregnancy_episode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "newborn" ADD CONSTRAINT "newborn_delivery_id_fkey" FOREIGN KEY ("delivery_id") REFERENCES "delivery"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_episode_id_fkey" FOREIGN KEY ("episode_id") REFERENCES "pregnancy_episode"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_from_facility_id_fkey" FOREIGN KEY ("from_facility_id") REFERENCES "facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral" ADD CONSTRAINT "referral_to_facility_id_fkey" FOREIGN KEY ("to_facility_id") REFERENCES "facility"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "referral_payload" ADD CONSTRAINT "referral_payload_referral_id_fkey" FOREIGN KEY ("referral_id") REFERENCES "referral"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "escalation_step" ADD CONSTRAINT "escalation_step_referral_id_fkey" FOREIGN KEY ("referral_id") REFERENCES "referral"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_referral_id_fkey" FOREIGN KEY ("referral_id") REFERENCES "referral"("id") ON DELETE SET NULL ON UPDATE CASCADE;
