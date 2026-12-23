-- AlterTable
ALTER TABLE "admission_applications" ADD COLUMN     "idempotency_key" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "admission_applications_idempotency_key_key" ON "admission_applications"("idempotency_key");

