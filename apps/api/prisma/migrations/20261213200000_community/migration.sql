-- Community (contract v2.9). Additive only.
CREATE TABLE "community_room" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "host_role" "Role",
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "community_room_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "community_room_slug_key" ON "community_room"("slug");

CREATE TABLE "community_profile" (
    "mother_id" UUID NOT NULL,
    "handle" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "community_profile_pkey" PRIMARY KEY ("mother_id")
);
CREATE UNIQUE INDEX "community_profile_handle_key" ON "community_profile"("handle");

CREATE TABLE "community_post" (
    "id" UUID NOT NULL,
    "room_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "author_kind" TEXT NOT NULL,
    "author_mother_id" UUID,
    "author_user_id" UUID,
    "author_name" TEXT NOT NULL,
    "author_facility" TEXT,
    "facility_id" UUID,
    "idem_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'VISIBLE',
    "hidden_reason" TEXT,
    "danger_sign" BOOLEAN NOT NULL DEFAULT false,
    "score" INTEGER NOT NULL DEFAULT 0,
    "reply_count" INTEGER NOT NULL DEFAULT 0,
    "answered_by_staff" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "community_post_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "community_post_idem_key_key" ON "community_post"("idem_key");
CREATE INDEX "community_post_room_id_created_at_idx" ON "community_post"("room_id", "created_at");
CREATE INDEX "community_post_status_idx" ON "community_post"("status");
CREATE INDEX "community_post_author_mother_id_idx" ON "community_post"("author_mother_id");

CREATE TABLE "community_reply" (
    "id" UUID NOT NULL,
    "post_id" UUID NOT NULL,
    "parent_id" UUID,
    "body" TEXT NOT NULL,
    "author_kind" TEXT NOT NULL,
    "author_mother_id" UUID,
    "author_user_id" UUID,
    "author_name" TEXT NOT NULL,
    "author_facility" TEXT,
    "facility_id" UUID,
    "idem_key" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'VISIBLE',
    "hidden_reason" TEXT,
    "danger_sign" BOOLEAN NOT NULL DEFAULT false,
    "score" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    CONSTRAINT "community_reply_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "community_reply_idem_key_key" ON "community_reply"("idem_key");
CREATE INDEX "community_reply_post_id_created_at_idx" ON "community_reply"("post_id", "created_at");
CREATE INDEX "community_reply_status_idx" ON "community_reply"("status");

CREATE TABLE "community_vote" (
    "id" UUID NOT NULL,
    "voter_key" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "value" INTEGER NOT NULL,
    CONSTRAINT "community_vote_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "community_vote_voter_key_target_type_target_id_key" ON "community_vote"("voter_key", "target_type", "target_id");
CREATE INDEX "community_vote_target_type_target_id_idx" ON "community_vote"("target_type", "target_id");

CREATE TABLE "community_report" (
    "id" UUID NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "reporter_key" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolved_at" TIMESTAMP(3),
    CONSTRAINT "community_report_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "community_report_reporter_key_target_type_target_id_key" ON "community_report"("reporter_key", "target_type", "target_id");
CREATE INDEX "community_report_target_type_target_id_idx" ON "community_report"("target_type", "target_id");
CREATE INDEX "community_report_status_idx" ON "community_report"("status");

CREATE TABLE "community_notice" (
    "id" UUID NOT NULL,
    "mother_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "post_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "community_notice_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "community_notice_mother_id_read_created_at_idx" ON "community_notice"("mother_id", "read", "created_at");

-- The five rooms. Fixed ids so the demo reset and every environment agree.
INSERT INTO "community_room" ("id", "slug", "name", "description", "host_role", "sort_order") VALUES
  ('01930000-0000-7000-8000-000000000001', 'pregnancy', 'Pregnancy questions', 'Ask and share about the weeks of pregnancy, tests and feeling unwell.', NULL, 1),
  ('01930000-0000-7000-8000-000000000002', 'nutrition', 'Food and nutrition', 'What to eat, iron and vitamins, and staying strong.', NULL, 2),
  ('01930000-0000-7000-8000-000000000003', 'postnatal', 'After the baby comes', 'Breastfeeding, newborn care and recovering after birth.', NULL, 3),
  ('01930000-0000-7000-8000-000000000004', 'clinic', 'Clinic and visits', 'Antenatal visits, what to bring, and how Mama Care works.', NULL, 4),
  ('01930000-0000-7000-8000-000000000005', 'ask-a-nurse', 'Ask a nurse', 'Hosted by nurses and doctors. Nurse answers show first.', 'NURSING', 5)
ON CONFLICT ("slug") DO NOTHING;
