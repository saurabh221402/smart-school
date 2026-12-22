-- CreateEnum
CREATE TYPE "EnquiryStage" AS ENUM ('enquiry', 'visit_scheduled', 'application', 'test', 'offer', 'admitted', 'lost');

-- CreateTable
CREATE TABLE "daily_metrics" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "key" TEXT NOT NULL,
    "value" DOUBLE PRECISION NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "daily_metrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "push_subscriptions" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "endpoint" TEXT NOT NULL,
    "keys" JSONB NOT NULL,
    "user_agent" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "website_sites" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "custom_domain" TEXT,
    "published" BOOLEAN NOT NULL DEFAULT false,
    "brand_color" TEXT NOT NULL DEFAULT '#4f46e5',
    "tagline" TEXT,
    "about" TEXT,
    "principal_message" TEXT,
    "facilities" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "admission_info" TEXT,
    "fee_info" TEXT,
    "contact_email" TEXT,
    "map_url" TEXT,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "website_sites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "enquiries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "child_name" TEXT NOT NULL,
    "class_sought" TEXT NOT NULL,
    "guardian_name" TEXT NOT NULL,
    "mobile" TEXT NOT NULL,
    "email" TEXT,
    "message" TEXT,
    "source" TEXT NOT NULL DEFAULT 'website',
    "stage" "EnquiryStage" NOT NULL DEFAULT 'enquiry',
    "wants_visit" BOOLEAN NOT NULL DEFAULT false,
    "owner_membership_id" UUID,
    "next_follow_up_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "enquiries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "daily_metrics_organization_id_idx" ON "daily_metrics"("organization_id");

-- CreateIndex
CREATE INDEX "daily_metrics_branch_id_key_date_idx" ON "daily_metrics"("branch_id", "key", "date");

-- CreateIndex
CREATE UNIQUE INDEX "daily_metrics_branch_id_date_key_key" ON "daily_metrics"("branch_id", "date", "key");

-- CreateIndex
CREATE UNIQUE INDEX "push_subscriptions_endpoint_key" ON "push_subscriptions"("endpoint");

-- CreateIndex
CREATE INDEX "push_subscriptions_user_id_idx" ON "push_subscriptions"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "website_sites_branch_id_key" ON "website_sites"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "website_sites_slug_key" ON "website_sites"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "website_sites_custom_domain_key" ON "website_sites"("custom_domain");

-- CreateIndex
CREATE INDEX "website_sites_organization_id_idx" ON "website_sites"("organization_id");

-- CreateIndex
CREATE INDEX "enquiries_organization_id_idx" ON "enquiries"("organization_id");

-- CreateIndex
CREATE INDEX "enquiries_branch_id_stage_created_at_idx" ON "enquiries"("branch_id", "stage", "created_at");
