-- CreateEnum
CREATE TYPE "ApplicationStatus" AS ENUM ('pending_payment', 'submitted', 'approved', 'rejected');

-- AlterTable
ALTER TABLE "enquiries" ADD COLUMN     "lost_reason" TEXT,
ADD COLUMN     "student_id" UUID;

-- CreateTable
CREATE TABLE "enquiry_events" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "enquiry_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "from_stage" TEXT,
    "to_stage" TEXT,
    "note" TEXT,
    "follow_up_at" TIMESTAMPTZ(3),
    "by" UUID,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "enquiry_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admission_applications" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "enquiry_id" UUID,
    "number" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "status" "ApplicationStatus" NOT NULL DEFAULT 'submitted',
    "class_sought" TEXT NOT NULL,
    "child_name" TEXT NOT NULL,
    "guardian_name" TEXT NOT NULL,
    "mobile" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "fee" BIGINT NOT NULL DEFAULT 0,
    "gateway_order_id" TEXT,
    "gateway_payment_id" TEXT,
    "paid_at" TIMESTAMPTZ(3),
    "student_id" UUID,
    "receipt_id" UUID,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "admission_applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "enquiry_events_organization_id_idx" ON "enquiry_events"("organization_id");

-- CreateIndex
CREATE INDEX "enquiry_events_enquiry_id_at_idx" ON "enquiry_events"("enquiry_id", "at");

-- CreateIndex
CREATE UNIQUE INDEX "admission_applications_token_key" ON "admission_applications"("token");

-- CreateIndex
CREATE UNIQUE INDEX "admission_applications_gateway_order_id_key" ON "admission_applications"("gateway_order_id");

-- CreateIndex
CREATE INDEX "admission_applications_organization_id_idx" ON "admission_applications"("organization_id");

-- CreateIndex
CREATE INDEX "admission_applications_branch_id_status_idx" ON "admission_applications"("branch_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "admission_applications_branch_id_number_key" ON "admission_applications"("branch_id", "number");

