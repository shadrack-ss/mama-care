-- Real SMS delivery: retry bookkeeping on the existing notification table (all additive).
ALTER TABLE "notification" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "notification" ADD COLUMN "last_error" TEXT;
ALTER TABLE "notification" ADD COLUMN "next_attempt_at" TIMESTAMP(3);
ALTER TABLE "notification" ADD COLUMN "cost" DOUBLE PRECISION;
CREATE INDEX "notification_channel_delivery_status_next_attempt_at_idx" ON "notification"("channel", "delivery_status", "next_attempt_at");
