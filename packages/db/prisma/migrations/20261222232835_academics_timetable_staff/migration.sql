-- CreateEnum
CREATE TYPE "MarksSheetStatus" AS ENUM ('draft', 'submitted');

-- CreateEnum
CREATE TYPE "MarkCode" AS ENUM ('AB', 'EX', 'ML');

-- CreateEnum
CREATE TYPE "ReportCardStatus" AS ENUM ('generated', 'published', 'withheld');

-- CreateEnum
CREATE TYPE "SubmissionStatus" AS ENUM ('submitted', 'checked', 'redo');

-- CreateEnum
CREATE TYPE "StaffAttendanceStatus" AS ENUM ('present', 'absent', 'half_day', 'on_leave');

-- CreateTable
CREATE TABLE "grade_scales" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "bands" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "grade_scales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_schemes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "preset" TEXT,
    "grade_scale_id" UUID NOT NULL,
    "co_scholastic_scale_id" UUID,
    "blocks" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "assessment_schemes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assessment_scheme_classes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "scheme_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,

    CONSTRAINT "assessment_scheme_classes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "terms" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "scheme_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "weightage" INTEGER NOT NULL DEFAULT 100,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "terms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exams" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "scheme_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "weightage" INTEGER NOT NULL,
    "max_marks" INTEGER NOT NULL DEFAULT 100,
    "schedule_published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "exams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exam_subjects" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "max_marks" INTEGER NOT NULL,
    "date" DATE,
    "start_time" TEXT,
    "duration_min" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "exam_subjects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marks_sheets" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "exam_subject_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "status" "MarksSheetStatus" NOT NULL DEFAULT 'draft',
    "submitted_by" UUID,
    "submitted_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "marks_sheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marks" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "exam_subject_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "value" DECIMAL(6,2),
    "code" "MarkCode",
    "entered_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "marks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "co_scholastic_grades" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "grade" TEXT NOT NULL,
    "entered_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "co_scholastic_grades_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "remarks" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "entered_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "remarks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_cards" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "file_id" UUID,
    "status" "ReportCardStatus" NOT NULL DEFAULT 'generated',
    "data" JSONB NOT NULL,
    "generated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "report_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "result_publications" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "published_at" TIMESTAMPTZ(3) NOT NULL,
    "published_by" UUID NOT NULL,
    "unpublished_at" TIMESTAMPTZ(3),
    "hold_for_dues" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "result_publications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_card_runs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "term_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "total" INTEGER NOT NULL DEFAULT 0,
    "done" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "requested_by" UUID NOT NULL,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "report_card_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bell_schedules" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "days" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6]::INTEGER[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "bell_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "periods" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "schedule_id" UUID NOT NULL,
    "order" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "start_time" TEXT NOT NULL,
    "end_time" TEXT NOT NULL,
    "is_break" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timetable_slots" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "day" INTEGER NOT NULL,
    "period_id" UUID NOT NULL,
    "subject_id" UUID,
    "teacher_membership_id" UUID,
    "room" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "timetable_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "homework" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "details" TEXT,
    "file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "assigned_on" DATE NOT NULL,
    "due_on" DATE NOT NULL,
    "allow_submission" BOOLEAN NOT NULL DEFAULT true,
    "created_by" UUID NOT NULL,
    "digested_at" TIMESTAMPTZ(3),
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "homework_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "homework_submissions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "homework_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "file_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "note" TEXT,
    "status" "SubmissionStatus" NOT NULL DEFAULT 'submitted',
    "remark" TEXT,
    "submitted_by" UUID NOT NULL,
    "checked_by" UUID,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checked_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "homework_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_attendance" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "status" "StaffAttendanceStatus" NOT NULL,
    "check_in_at" TIMESTAMPTZ(3),
    "check_out_at" TIMESTAMPTZ(3),
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "distance_m" INTEGER,
    "outside_geofence" BOOLEAN NOT NULL DEFAULT false,
    "source" TEXT NOT NULL DEFAULT 'self',
    "marked_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_types" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "yearly_quota" DECIMAL(5,1) NOT NULL,
    "paid" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_leave_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "staff_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "half_day" BOOLEAN NOT NULL DEFAULT false,
    "days" DECIMAL(5,1) NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'pending',
    "requested_by" UUID NOT NULL,
    "decided_by" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "comment" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "substitutions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "slot_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "absent_membership_id" UUID NOT NULL,
    "substitute_membership_id" UUID NOT NULL,
    "assigned_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "substitutions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "grade_scales_organization_id_idx" ON "grade_scales"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "grade_scales_branch_id_name_key" ON "grade_scales"("branch_id", "name");

-- CreateIndex
CREATE INDEX "assessment_schemes_organization_id_idx" ON "assessment_schemes"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_schemes_academic_year_id_name_key" ON "assessment_schemes"("academic_year_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "assessment_scheme_classes_class_id_key" ON "assessment_scheme_classes"("class_id");

-- CreateIndex
CREATE INDEX "assessment_scheme_classes_organization_id_idx" ON "assessment_scheme_classes"("organization_id");

-- CreateIndex
CREATE INDEX "assessment_scheme_classes_scheme_id_idx" ON "assessment_scheme_classes"("scheme_id");

-- CreateIndex
CREATE INDEX "terms_organization_id_idx" ON "terms"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "terms_scheme_id_order_key" ON "terms"("scheme_id", "order");

-- CreateIndex
CREATE INDEX "exams_organization_id_idx" ON "exams"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "exams_term_id_order_key" ON "exams"("term_id", "order");

-- CreateIndex
CREATE INDEX "exam_subjects_organization_id_idx" ON "exam_subjects"("organization_id");

-- CreateIndex
CREATE INDEX "exam_subjects_class_id_idx" ON "exam_subjects"("class_id");

-- CreateIndex
CREATE UNIQUE INDEX "exam_subjects_exam_id_class_id_subject_id_key" ON "exam_subjects"("exam_id", "class_id", "subject_id");

-- CreateIndex
CREATE INDEX "marks_sheets_organization_id_idx" ON "marks_sheets"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "marks_sheets_exam_subject_id_section_id_key" ON "marks_sheets"("exam_subject_id", "section_id");

-- CreateIndex
CREATE INDEX "marks_organization_id_idx" ON "marks"("organization_id");

-- CreateIndex
CREATE INDEX "marks_student_id_idx" ON "marks"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "marks_exam_subject_id_student_id_key" ON "marks"("exam_subject_id", "student_id");

-- CreateIndex
CREATE INDEX "co_scholastic_grades_organization_id_idx" ON "co_scholastic_grades"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "co_scholastic_grades_term_id_student_id_subject_id_key" ON "co_scholastic_grades"("term_id", "student_id", "subject_id");

-- CreateIndex
CREATE INDEX "remarks_organization_id_idx" ON "remarks"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "remarks_term_id_student_id_kind_key" ON "remarks"("term_id", "student_id", "kind");

-- CreateIndex
CREATE INDEX "report_cards_organization_id_idx" ON "report_cards"("organization_id");

-- CreateIndex
CREATE INDEX "report_cards_section_id_term_id_idx" ON "report_cards"("section_id", "term_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_cards_term_id_student_id_key" ON "report_cards"("term_id", "student_id");

-- CreateIndex
CREATE INDEX "result_publications_organization_id_idx" ON "result_publications"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "result_publications_term_id_class_id_key" ON "result_publications"("term_id", "class_id");

-- CreateIndex
CREATE INDEX "report_card_runs_organization_id_idx" ON "report_card_runs"("organization_id");

-- CreateIndex
CREATE INDEX "report_card_runs_section_id_term_id_created_at_idx" ON "report_card_runs"("section_id", "term_id", "created_at");

-- CreateIndex
CREATE INDEX "bell_schedules_organization_id_idx" ON "bell_schedules"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "bell_schedules_academic_year_id_name_key" ON "bell_schedules"("academic_year_id", "name");

-- CreateIndex
CREATE INDEX "periods_organization_id_idx" ON "periods"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "periods_schedule_id_order_key" ON "periods"("schedule_id", "order");

-- CreateIndex
CREATE INDEX "timetable_slots_organization_id_idx" ON "timetable_slots"("organization_id");

-- CreateIndex
CREATE INDEX "timetable_slots_teacher_membership_id_day_period_id_idx" ON "timetable_slots"("teacher_membership_id", "day", "period_id");

-- CreateIndex
CREATE INDEX "timetable_slots_branch_id_academic_year_id_idx" ON "timetable_slots"("branch_id", "academic_year_id");

-- CreateIndex
CREATE UNIQUE INDEX "timetable_slots_section_id_day_period_id_key" ON "timetable_slots"("section_id", "day", "period_id");

-- CreateIndex
CREATE INDEX "homework_organization_id_idx" ON "homework"("organization_id");

-- CreateIndex
CREATE INDEX "homework_section_id_due_on_idx" ON "homework"("section_id", "due_on");

-- CreateIndex
CREATE INDEX "homework_submissions_organization_id_idx" ON "homework_submissions"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "homework_submissions_homework_id_student_id_key" ON "homework_submissions"("homework_id", "student_id");

-- CreateIndex
CREATE INDEX "staff_attendance_organization_id_idx" ON "staff_attendance"("organization_id");

-- CreateIndex
CREATE INDEX "staff_attendance_branch_id_date_idx" ON "staff_attendance"("branch_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "staff_attendance_staff_id_date_key" ON "staff_attendance"("staff_id", "date");

-- CreateIndex
CREATE INDEX "leave_types_organization_id_idx" ON "leave_types"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_branch_id_code_key" ON "leave_types"("branch_id", "code");

-- CreateIndex
CREATE INDEX "staff_leave_requests_organization_id_idx" ON "staff_leave_requests"("organization_id");

-- CreateIndex
CREATE INDEX "staff_leave_requests_staff_id_from_date_idx" ON "staff_leave_requests"("staff_id", "from_date");

-- CreateIndex
CREATE INDEX "staff_leave_requests_branch_id_status_idx" ON "staff_leave_requests"("branch_id", "status");

-- CreateIndex
CREATE INDEX "substitutions_organization_id_idx" ON "substitutions"("organization_id");

-- CreateIndex
CREATE INDEX "substitutions_branch_id_date_idx" ON "substitutions"("branch_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "substitutions_date_slot_id_key" ON "substitutions"("date", "slot_id");

-- CreateIndex
CREATE UNIQUE INDEX "substitutions_date_substitute_membership_id_period_id_key" ON "substitutions"("date", "substitute_membership_id", "period_id");

-- AddForeignKey
ALTER TABLE "assessment_scheme_classes" ADD CONSTRAINT "assessment_scheme_classes_scheme_id_fkey" FOREIGN KEY ("scheme_id") REFERENCES "assessment_schemes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "terms" ADD CONSTRAINT "terms_scheme_id_fkey" FOREIGN KEY ("scheme_id") REFERENCES "assessment_schemes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_scheme_id_fkey" FOREIGN KEY ("scheme_id") REFERENCES "assessment_schemes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exams" ADD CONSTRAINT "exams_term_id_fkey" FOREIGN KEY ("term_id") REFERENCES "terms"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exam_subjects" ADD CONSTRAINT "exam_subjects_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marks_sheets" ADD CONSTRAINT "marks_sheets_exam_subject_id_fkey" FOREIGN KEY ("exam_subject_id") REFERENCES "exam_subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marks" ADD CONSTRAINT "marks_exam_subject_id_fkey" FOREIGN KEY ("exam_subject_id") REFERENCES "exam_subjects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "periods" ADD CONSTRAINT "periods_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "bell_schedules"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "homework_submissions" ADD CONSTRAINT "homework_submissions_homework_id_fkey" FOREIGN KEY ("homework_id") REFERENCES "homework"("id") ON DELETE CASCADE ON UPDATE CASCADE;
