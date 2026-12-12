-- AlterTable
ALTER TABLE "app_user" ADD COLUMN     "staff_id" TEXT NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "app_user_staff_id_key" ON "app_user"("staff_id");

