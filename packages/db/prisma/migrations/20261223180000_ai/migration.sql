-- CreateTable
CREATE TABLE "ai_usage" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID,
    "membership_id" UUID,
    "purpose" TEXT NOT NULL,
    "question" TEXT,
    "tools" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "model" TEXT NOT NULL,
    "outcome" TEXT NOT NULL DEFAULT 'ok',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_remark_drafts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ai_remark_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "question_papers" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "ai_drafted" BOOLEAN NOT NULL DEFAULT false,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "question_papers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_usage_organization_id_idx" ON "ai_usage"("organization_id");

-- CreateIndex
CREATE INDEX "ai_usage_branch_id_created_at_idx" ON "ai_usage"("branch_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_remark_drafts_organization_id_idx" ON "ai_remark_drafts"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_remark_drafts_term_id_student_id_key" ON "ai_remark_drafts"("term_id", "student_id");

-- CreateIndex
CREATE INDEX "question_papers_organization_id_idx" ON "question_papers"("organization_id");

-- CreateIndex
CREATE INDEX "question_papers_branch_id_subject_id_idx" ON "question_papers"("branch_id", "subject_id");

