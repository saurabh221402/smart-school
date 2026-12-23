-- AlterTable
ALTER TABLE "class_subjects" ADD COLUMN     "periods_per_week" INTEGER;

-- CreateTable
CREATE TABLE "teacher_unavailability" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "day" INTEGER NOT NULL,
    "period_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "teacher_unavailability_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "teacher_unavailability_organization_id_idx" ON "teacher_unavailability"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_unavailability_academic_year_id_membership_id_day_p_key" ON "teacher_unavailability"("academic_year_id", "membership_id", "day", "period_id");

