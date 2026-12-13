-- Consent-based access to a mother's record from another facility (all additive).
CREATE TABLE "access_challenge" (
    "id" UUID NOT NULL,
    "mother_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "requested_by" UUID NOT NULL,
    "via" TEXT NOT NULL,
    "kin_id" UUID,
    "include_sensitive" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "consumed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "access_challenge_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "access_challenge_mother_id_created_at_idx" ON "access_challenge"("mother_id", "created_at");

CREATE TABLE "record_access" (
    "id" UUID NOT NULL,
    "mother_id" UUID NOT NULL,
    "facility_id" UUID NOT NULL,
    "granted_by" UUID NOT NULL,
    "consent_by" TEXT NOT NULL,
    "consent_kin_id" UUID,
    "include_sensitive" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_viewed_at" TIMESTAMP(3),
    "view_count" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "record_access_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "record_access_mother_id_facility_id_idx" ON "record_access"("mother_id", "facility_id");
CREATE INDEX "record_access_facility_id_expires_at_idx" ON "record_access"("facility_id", "expires_at");
