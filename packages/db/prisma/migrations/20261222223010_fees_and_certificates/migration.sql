-- CreateEnum
CREATE TYPE "FeeHeadKind" AS ENUM ('tuition', 'admission', 'annual', 'transport', 'exam', 'lab', 'activity', 'fine', 'other');

-- CreateEnum
CREATE TYPE "InstallmentPlan" AS ENUM ('monthly', 'quarterly', 'termwise', 'annual', 'custom');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('due', 'partially_paid', 'paid', 'overdue', 'waived', 'cancelled');

-- CreateEnum
CREATE TYPE "ConcessionType" AS ENUM ('sibling', 'staff_ward', 'merit', 'need_based', 'custom');

-- CreateEnum
CREATE TYPE "PaymentMode" AS ENUM ('cash', 'cheque', 'upi', 'card', 'bank_transfer', 'dd', 'online');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('pending', 'success', 'failed', 'bounced', 'cancelled', 'refunded');

-- CreateTable
CREATE TABLE "fee_heads" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "name_hi" TEXT,
    "kind" "FeeHeadKind" NOT NULL DEFAULT 'other',
    "gst_rate_bp" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fee_heads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_structures" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "class_id" UUID,
    "category" TEXT NOT NULL DEFAULT 'all',
    "name" TEXT NOT NULL,
    "plan" "InstallmentPlan" NOT NULL DEFAULT 'quarterly',
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fee_structures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_installments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "structure_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "due_on" DATE NOT NULL,
    "order" INTEGER NOT NULL,

    CONSTRAINT "fee_installments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_installment_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "installment_id" UUID NOT NULL,
    "head_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,

    CONSTRAINT "fee_installment_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_fee_plans" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "structure_id" UUID NOT NULL,
    "assigned_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_fee_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "structure_id" UUID,
    "installment_id" UUID,
    "number" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "due_on" DATE NOT NULL,
    "subtotal" BIGINT NOT NULL DEFAULT 0,
    "concession" BIGINT NOT NULL DEFAULT 0,
    "fine" BIGINT NOT NULL DEFAULT 0,
    "fine_waived" BOOLEAN NOT NULL DEFAULT false,
    "total" BIGINT NOT NULL DEFAULT 0,
    "paid" BIGINT NOT NULL DEFAULT 0,
    "balance" BIGINT NOT NULL DEFAULT 0,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'due',
    "last_reminder_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_lines" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "head_id" UUID,
    "name" TEXT NOT NULL,
    "amount" BIGINT NOT NULL,
    "concession" BIGINT NOT NULL DEFAULT 0,
    "gst_rate_bp" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "concessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "type" "ConcessionType" NOT NULL,
    "mode" TEXT NOT NULL,
    "value" BIGINT NOT NULL,
    "head_ids" UUID[],
    "reason" TEXT NOT NULL,
    "estimated_amount" BIGINT NOT NULL,
    "approval_level" TEXT NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'pending',
    "requested_by" UUID NOT NULL,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "concessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fine_rules" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "amount" BIGINT NOT NULL DEFAULT 0,
    "grace_days" INTEGER NOT NULL DEFAULT 0,
    "cap" BIGINT,
    "slabs" JSONB NOT NULL DEFAULT '[]',
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fine_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "mode" "PaymentMode" NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'pending',
    "idempotency_key" TEXT NOT NULL,
    "gateway" TEXT,
    "gateway_order_id" TEXT,
    "gateway_payment_id" TEXT,
    "intended_invoice_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "received_by" UUID,
    "payer_user_id" UUID,
    "received_on" DATE,
    "cheque_no" TEXT,
    "cheque_bank" TEXT,
    "cheque_date" DATE,
    "cheque_status" TEXT,
    "reference" TEXT,
    "note" TEXT,
    "settled_at" TIMESTAMPTZ(3),
    "settlement_fee" BIGINT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount" BIGINT NOT NULL,
    "reversed_at" TIMESTAMPTZ(3),

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "verify_token" TEXT NOT NULL,
    "file_id" UUID,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" TEXT,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "day_closes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "totals" JSONB NOT NULL,
    "cash_expected" BIGINT NOT NULL,
    "cash_counted" BIGINT NOT NULL,
    "difference" BIGINT NOT NULL,
    "note" TEXT,
    "closed_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "day_closes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "event_key" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "processed_at" TIMESTAMPTZ(3),
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certificates" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "serial_no" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "language" "Language" NOT NULL DEFAULT 'en',
    "verify_token" TEXT NOT NULL,
    "issued_by" UUID NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMPTZ(3),

    CONSTRAINT "certificates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fee_heads_organization_id_idx" ON "fee_heads"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_heads_branch_id_code_key" ON "fee_heads"("branch_id", "code");

-- CreateIndex
CREATE INDEX "fee_structures_organization_id_idx" ON "fee_structures"("organization_id");

-- CreateIndex
CREATE INDEX "fee_structures_branch_id_academic_year_id_idx" ON "fee_structures"("branch_id", "academic_year_id");

-- CreateIndex
CREATE INDEX "fee_installments_organization_id_idx" ON "fee_installments"("organization_id");

-- CreateIndex
CREATE INDEX "fee_installments_structure_id_idx" ON "fee_installments"("structure_id");

-- CreateIndex
CREATE INDEX "fee_installment_lines_organization_id_idx" ON "fee_installment_lines"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_installment_lines_installment_id_head_id_key" ON "fee_installment_lines"("installment_id", "head_id");

-- CreateIndex
CREATE INDEX "student_fee_plans_organization_id_idx" ON "student_fee_plans"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "student_fee_plans_student_id_structure_id_key" ON "student_fee_plans"("student_id", "structure_id");

-- CreateIndex
CREATE INDEX "invoices_organization_id_idx" ON "invoices"("organization_id");

-- CreateIndex
CREATE INDEX "invoices_branch_id_status_due_on_idx" ON "invoices"("branch_id", "status", "due_on");

-- CreateIndex
CREATE INDEX "invoices_student_id_status_idx" ON "invoices"("student_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_branch_id_number_key" ON "invoices"("branch_id", "number");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_student_id_installment_id_key" ON "invoices"("student_id", "installment_id");

-- CreateIndex
CREATE INDEX "invoice_lines_organization_id_idx" ON "invoice_lines"("organization_id");

-- CreateIndex
CREATE INDEX "invoice_lines_invoice_id_idx" ON "invoice_lines"("invoice_id");

-- CreateIndex
CREATE INDEX "concessions_organization_id_idx" ON "concessions"("organization_id");

-- CreateIndex
CREATE INDEX "concessions_student_id_idx" ON "concessions"("student_id");

-- CreateIndex
CREATE INDEX "fine_rules_organization_id_idx" ON "fine_rules"("organization_id");

-- CreateIndex
CREATE INDEX "fine_rules_branch_id_active_idx" ON "fine_rules"("branch_id", "active");

-- CreateIndex
CREATE UNIQUE INDEX "payments_gateway_order_id_key" ON "payments"("gateway_order_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_gateway_payment_id_key" ON "payments"("gateway_payment_id");

-- CreateIndex
CREATE INDEX "payments_organization_id_idx" ON "payments"("organization_id");

-- CreateIndex
CREATE INDEX "payments_branch_id_received_on_idx" ON "payments"("branch_id", "received_on");

-- CreateIndex
CREATE INDEX "payments_student_id_idx" ON "payments"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "payments_organization_id_idempotency_key_key" ON "payments"("organization_id", "idempotency_key");

-- CreateIndex
CREATE INDEX "payment_allocations_organization_id_idx" ON "payment_allocations"("organization_id");

-- CreateIndex
CREATE INDEX "payment_allocations_payment_id_idx" ON "payment_allocations"("payment_id");

-- CreateIndex
CREATE INDEX "payment_allocations_invoice_id_idx" ON "payment_allocations"("invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_payment_id_key" ON "receipts"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_verify_token_key" ON "receipts"("verify_token");

-- CreateIndex
CREATE INDEX "receipts_organization_id_idx" ON "receipts"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "receipts_branch_id_number_key" ON "receipts"("branch_id", "number");

-- CreateIndex
CREATE INDEX "day_closes_organization_id_idx" ON "day_closes"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "day_closes_branch_id_date_key" ON "day_closes"("branch_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "webhook_events_provider_event_key_key" ON "webhook_events"("provider", "event_key");

-- CreateIndex
CREATE UNIQUE INDEX "certificates_verify_token_key" ON "certificates"("verify_token");

-- CreateIndex
CREATE INDEX "certificates_organization_id_idx" ON "certificates"("organization_id");

-- CreateIndex
CREATE INDEX "certificates_student_id_idx" ON "certificates"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "certificates_branch_id_type_serial_no_key" ON "certificates"("branch_id", "type", "serial_no");

-- AddForeignKey
ALTER TABLE "fee_installments" ADD CONSTRAINT "fee_installments_structure_id_fkey" FOREIGN KEY ("structure_id") REFERENCES "fee_structures"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_installment_lines" ADD CONSTRAINT "fee_installment_lines_installment_id_fkey" FOREIGN KEY ("installment_id") REFERENCES "fee_installments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;
