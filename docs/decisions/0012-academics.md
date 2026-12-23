# 0012 — Academics: results, PDFs, timetable and staff (M6)

**Status:** accepted · 2026-12-23

| Topic | Decision |
| --- | --- |
| Result rules | Pure functions in `@smartschool/contracts/exams`. Term score = Σ(mark/max × exam weight), renormalised over exams that count; AB = 0, EX/ML excluded; cumulative = term percents weighted by term weightage. CBSE presets are copied into editable schemes ([ASSUMPTION] formats confirmed with pilot schools). |
| One computation | `termResults()` in `@smartschool/db` feeds preview, analysis, parent view and PDFs, so the printed card always equals the screen. The printed result is stored in `report_cards.data`. |
| PDFs | Self-contained HTML (escaped, no scripts) printed by headless Chromium through `playwright-core` with an explicit executable (`CHROMIUM_PATH`; Debian `chromium` + Noto fonts in the worker image) for correct Devanagari shaping. One browser per run; measured well under the 60 s / 40 cards budget. |
| Jobs | API writes `report_card_runs` + outbox event; the worker hands it to pg-boss (`report-cards`) so Chromium never runs inside a DB transaction. |
| Publishing | Per class and term; all sections need cards. Optional hold for overdue dues marks cards `withheld`, shown to families automatically once nothing is overdue. Unpublish within 24 h. |
| Timetable | Cells are `timetable_slots`; Postgres unique (year, teacher, day, period) makes teacher double-booking impossible; room clashes checked in the app. Teacher timetables are derived, never stored. |
| Homework digest | Homework rows carry `digested_at`; one message per child per day at `homework.digestAt`. |
| Staff | Geofence uses haversine distance to the branch coordinates; outside → flagged inbox item, never blocked. Leave days count branch working days; approval writes `on_leave` attendance and per-day "needs substitute" items. Substitutions carry `period_id` with a unique (date, substitute, period). |
| Student login | Off by default; policy checked when the membership loads, so turning it off blocks at once (IAM cache invalidated on change). Accounts by the student's own mobile (OTP) or a school-generated username + password (`users.username`). |
| Reference data on deploy | `scripts/reference.ts` runs after migrations so new permissions reach system roles on every release. |
