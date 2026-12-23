-- AlterTable
ALTER TABLE "website_sites" ADD COLUMN     "google_business_url" TEXT,
ADD COLUMN     "social_links" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "enquiries" ADD COLUMN     "campaign_id" UUID,
ADD COLUMN     "marketing_opt_in" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "referred_by_guardian_id" UUID,
ADD COLUMN     "utm_source" TEXT;

-- CreateTable
CREATE TABLE "admission_campaigns" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "headline" TEXT NOT NULL,
    "body" TEXT,
    "offer" TEXT,
    "classes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "starts_on" DATE NOT NULL,
    "ends_on" DATE NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "admission_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guardian_referral_codes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "guardian_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "guardian_referral_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_broadcasts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "campaign_id" UUID,
    "message" TEXT NOT NULL,
    "audience" JSONB NOT NULL,
    "recipients" INTEGER NOT NULL,
    "credits" INTEGER NOT NULL,
    "sent_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "campaign_broadcasts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "admission_campaigns_organization_id_idx" ON "admission_campaigns"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "admission_campaigns_branch_id_slug_key" ON "admission_campaigns"("branch_id", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "guardian_referral_codes_guardian_id_key" ON "guardian_referral_codes"("guardian_id");

-- CreateIndex
CREATE INDEX "guardian_referral_codes_organization_id_idx" ON "guardian_referral_codes"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "guardian_referral_codes_organization_id_code_key" ON "guardian_referral_codes"("organization_id", "code");

-- CreateIndex
CREATE INDEX "campaign_broadcasts_organization_id_idx" ON "campaign_broadcasts"("organization_id");

