-- FR-TTB-01: a teacher is never in two sections in the same period.
CREATE UNIQUE INDEX "timetable_slots_academic_year_id_teacher_membership_id_day__key" ON "timetable_slots"("academic_year_id", "teacher_membership_id", "day", "period_id");
