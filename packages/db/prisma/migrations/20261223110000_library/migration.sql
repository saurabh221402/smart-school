-- CreateEnum
CREATE TYPE "BookCopyStatus" AS ENUM ('available', 'issued', 'lost', 'withdrawn');

-- CreateTable
CREATE TABLE "books" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "authors" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "isbn" TEXT,
    "publisher" TEXT,
    "year" INTEGER,
    "subject" TEXT,
    "rack" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "books_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_copies" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "book_id" UUID NOT NULL,
    "accession_no" TEXT NOT NULL,
    "status" "BookCopyStatus" NOT NULL DEFAULT 'available',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "book_copies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "book_loans" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "copy_id" UUID NOT NULL,
    "student_id" UUID,
    "staff_id" UUID,
    "issued_on" DATE NOT NULL,
    "due_on" DATE NOT NULL,
    "returned_on" DATE,
    "lost" BOOLEAN NOT NULL DEFAULT false,
    "fine" BIGINT NOT NULL DEFAULT 0,
    "fine_status" TEXT NOT NULL DEFAULT 'none',
    "invoice_id" UUID,
    "reminded_at" TIMESTAMPTZ(3),
    "issued_by" UUID NOT NULL,
    "returned_by" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "book_loans_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "books_organization_id_idx" ON "books"("organization_id");

-- CreateIndex
CREATE INDEX "books_branch_id_isbn_idx" ON "books"("branch_id", "isbn");

-- CreateIndex
CREATE INDEX "book_copies_organization_id_idx" ON "book_copies"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "book_copies_branch_id_accession_no_key" ON "book_copies"("branch_id", "accession_no");

-- CreateIndex
CREATE INDEX "book_loans_organization_id_idx" ON "book_loans"("organization_id");

-- CreateIndex
CREATE INDEX "book_loans_copy_id_returned_on_idx" ON "book_loans"("copy_id", "returned_on");

-- CreateIndex
CREATE INDEX "book_loans_student_id_returned_on_idx" ON "book_loans"("student_id", "returned_on");

-- CreateIndex
CREATE INDEX "book_loans_staff_id_returned_on_idx" ON "book_loans"("staff_id", "returned_on");

-- CreateIndex
CREATE INDEX "book_loans_branch_id_due_on_idx" ON "book_loans"("branch_id", "due_on");

-- AddForeignKey
ALTER TABLE "book_copies" ADD CONSTRAINT "book_copies_book_id_fkey" FOREIGN KEY ("book_id") REFERENCES "books"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A copy can be on only one open loan at a time.
CREATE UNIQUE INDEX "book_loans_one_open_per_copy" ON "book_loans" ("copy_id") WHERE "returned_on" IS NULL;
