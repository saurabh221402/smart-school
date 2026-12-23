# 006 — Academics (M6)

- **Goal:** First CBSE term report cards published; daily academic work (timetable, homework, staff attendance and leave) runs in the app; owners see trends and at-risk students.
- **Requirement IDs:** FR-EXM-01..07 · FR-TTB-01 · FR-HW-01, 02 · FR-STF-02..04 · FR-DSH-05..07 · FR-AUTH-08.
- **User stories:**
  - Principal copies a CBSE pattern, publishes date sheets, watches marks entry, generates report cards per section and publishes per class (optionally holding results for unpaid dues).
  - Teacher enters marks in a keyboard grid, writes remarks and co-scholastic grades, posts homework, checks submissions, checks in from the phone, applies for leave and sees substitutions.
  - Parent downloads the report card, sees exam dates, homework (one evening digest), the timetable and a progress page with early warnings.
  - Owner compares branches (Premium), sees monthly/weekly trends, dues ageing, admissions funnel, results by class/subject and teacher activity.
- **Screens:** /exams, /exams/[examId], /marks, /marks/sheet, /marks/holistic, /results, /results/analysis, /timetable, /homework, /homework/[id], /staff-desk, /analytics, student profile (progress + student login cards).
- **API:** /exams/*, /results/*, /timetable/*, /homework/*, /staff-attendance/*, /leave/*, /substitutions/*, /analytics/*, /students/:id/login.
- **Database:** grade_scales, assessment_schemes(+classes), terms, exams, exam_subjects, marks_sheets, marks, co_scholastic_grades, remarks, report_cards, report_card_runs, result_publications, bell_schedules, periods, timetable_slots (unique teacher per period), homework, homework_submissions, staff_attendance, leave_types, staff_leave_requests, substitutions; users.username.
- **Jobs and notifications:** report-cards (pg-boss, Chromium), homework-digest every 15 min at the branch time; messages results_published, exam_schedule, homework_digest, substitute_assigned, staff_leave_decision.
- **Permissions:** exams.configure, marks.enter (A: own section-subjects), results.publish, results.view (S: published only), timetable.manage, homework.manage/view/submit, staff.checkin, staff.manage, leave.staff.apply/approve, reports.view (O for branch comparison, B for trends).
- **Edge cases:** absent (AB) counts zero, exempt/medical renormalise weights; submit requires every student; unlock blocked once results are published; unpublish only within 24 h; a failed generation marks the run failed; withheld cards appear once dues clear; check-in without location or outside radius is flagged not blocked; leave over quota refused; substitute never double-booked (DB unique + checks); student login blocked immediately when the school turns it off.
- **Acceptance tests:** apps/api/test/{exams,timetable-homework,staff-ops,analytics}.test.ts; apps/worker/src/{report-cards,homework}.test.ts (40 real PDFs < 60 s when Chromium is present); packages/contracts/src/exams.test.ts.
- **Out of scope:** AI remarks (FR-EXM-08, M9), timetable auto-generation (FR-TTB-02, M8), payroll from attendance (M8).
