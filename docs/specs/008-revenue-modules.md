# 008 — Revenue modules (M8)

Requirements: FR-TRN-01..03, FR-PAY-01..03, FR-LIB-01, FR-ADM-02/03, FR-ATT-00 (UI), FR-TTB-02, FR-FEE-13, FR-FEE-14, FR-BIL-09, FR-RPT-02, FR-WEB-03, FR-WEB-04, FR-I18N-05. Payroll, library, admissions CRM and the rest of M8 follow in later sections.
Decisions: [ADR 0014](../decisions/0014-revenue-modules.md).

## Transport (FR-TRN-01..03)

**Data.** `vehicles`, `transport_routes` + ordered `route_stops` (times, optional coordinates, km from school),
`transport_fee_slabs` (→ `fee_structures`), `student_transport` (one per student per year), `trips` (route × day ×
pickup/drop), `trip_locations` (30 days), `boarding_events` (unique per trip, child, kind).

**API** (`/api/v1/transport`, module `transport`):

| Route | Permission | Notes |
| --- | --- | --- |
| `GET/POST /vehicles`, `PUT/DELETE /vehicles/:id` | transport.manage | registration unique per branch |
| `GET/POST /routes`, `PUT/DELETE /routes/:id`, `GET /routes/:id/students` | transport.manage | capacity warning near 90% and over 100% |
| `GET/POST /slabs` | transport.manage | creates the fee structure |
| `PUT/DELETE /students/:id` | transport.manage | assigns the slab fee unless `assignFee: false` |
| `GET /students/:id` | transport.track (S) | parent view: stops, contacts, live ETA, today's marks |
| `GET /live` | transport.track (B) | today's trips with counts and map link |
| `GET /today`, `POST /trips`, `GET /trips/:id`, `POST /trips/:id/end` | transport.operate | starting twice resumes; an ended trip cannot restart |
| `POST /trips/:id/locations` | transport.operate | 409 `trip_ended` outside the trip |
| `POST /trips/:id/boarding` | transport.operate | last write wins by event time; `{ applied, stale }` |

**Web.** `/transport` (routes, buses, fee slabs, today), `/bus` and `/bus/[id]` (attendant: start trip, GPS with
screen wake lock, on/off/absent marks that work offline), bus card on the student page for families.

**Worker.** `transport-housekeeping` every 30 minutes: close trips older than 4 hours, delete location history older than 30 days.

**Tests.** `apps/api/test/transport.test.ts` (FR-TRN-01..03), `apps/worker/src/transport.test.ts`, `packages/contracts/src/transport.test.ts`.

## Payroll (FR-PAY-01..03)

**Data.** `salary_structures` (components json), `staff_salaries` (basic + per-person fixed amounts), `payroll_runs`
(branch × month, draft/locked, totals), `payslips` (lines json, LOP auto and final), `pay_adjustments` (arrears/recovery by month).

**Computation** (`contracts/payroll.computePay`, unit tested): basic + earnings → gross; LWP = gross × LOP ÷ days;
deductions on earned basic/gross with cap and gross ceiling; fixed deductions not prorated; net ≥ 0.

**API** (`/api/v1/payroll`, module `payroll`): structures, staff salaries, adjustments, runs (create, get, recompute,
edit payslip LOP/note, lock, delete draft), `runs/:id/bank-file` (CSV, locked only) and `bank-file/missing`,
`payslips/mine`, `payslips/:id`. Manage routes need `payroll.manage`; payslips need `payslips.view` plus ownership or `payroll.manage`.

**Web.** `/payroll` (runs with review table and lock dialog, salaries, structures editor), `/payslips` and printable `/payslips/[id]`.

**Tests.** `apps/api/test/payroll.test.ts`, `packages/contracts/src/payroll.test.ts`.

## Library (FR-LIB-01)

**Data.** `books` (title, authors, ISBN, rack), `book_copies` (accession number unique per branch; available/issued/lost/withdrawn),
`book_loans` (student or staff, due date, fine, fine status, invoice, reminder time). Settings: `library.loanDays` (14),
`library.finePerDay` (₹1), `library.maxBooks` (student 2, staff 5).

**API** (`/api/v1/library`, module `library`, `library.manage` unless noted): summary, books (search by title, author,
ISBN, accession no.), `isbn/:isbn` lookup, add book with copies, add copies, withdraw copy, `borrower?code=`, `issue`,
`return` (with `lost`), loans (open/overdue/returned), staff fine settle/waive, `students/:id` (`library.view`, S scope).

**Worker.** `library-overdue` daily at 10:00: guardians (in-app and WhatsApp) or the staff member (in-app), then weekly.

**Web.** `/library` (desk, catalogue with ISBN lookup, loans), library card on the student page.

**Tests.** `apps/api/test/library.test.ts`, `apps/worker/src/library.test.ts`, `packages/contracts/src/library.test.ts`, Open Library adapter test.

## Admissions CRM (FR-ADM-02/03)

**Data.** `enquiries` (+ `lost_reason`, `student_id`), `enquiry_events`, `admission_applications` (number `APP/<branch>/<year>/<n>`,
token, status pending_payment/submitted/approved/rejected, form data, fee, gateway order and payment, student, receipt).
Settings: `admissions.onlineApplications`, `admissions.registrationFee` (₹).

**API.** Public: `GET public/sites/:slug/application-form`, `POST public/sites/:slug/applications` (Idempotency-Key),
`GET public/applications/:token`. Staff (`admissions_crm.manage`, module `admissions_crm`): `admissions/pipeline`,
`admissions/enquiries/:id` (GET, PATCH stage/owner/follow-up, POST notes), `admissions/report`, `admissions/applications`
(list, get, approve with section, reject with comment).

**Worker.** `enquiry-follow-ups` every 15 minutes.

**Web.** `/admissions` (board with drag and drop, enquiry drawer with history and notes, applications review, conversion
report), public `/s/[slug]/apply` and `/apply/[token]`, "Apply online" on the school site, inbox labels and links.

**Tests.** `apps/api/test/admissions.test.ts`, `apps/worker/src/admissions.test.ts`, `packages/contracts/src/admissions.test.ts`.

## Attendance modes (FR-ATT-00 UI)

Settings `attendance.mode`, `attendance.modeFrom`, `attendance.periodPresentPct`. API: `GET /attendance/my-periods`,
`GET|PUT /attendance/sections/:id?slot=am|pm|p:<periodId>`; the day roster returns `mode` and `parts` and is read-only in
non-daily modes (PUT without a slot answers 409 `mark_by_period`). Web: "My periods today" on /attendance, part chips on
the section page, offline queue keyed by section, date and part. Tests: `apps/api/test/period-attendance.test.ts`.

## Auto-generate timetable (FR-TTB-02)

Data: `class_subjects.periods_per_week`, `teacher_unavailability`. API (`timetable.manage`): `GET /timetable/requirements`,
`PUT /timetable/requirements/:classId`, `GET /timetable/availability`, `PUT /timetable/availability/:membershipId`,
`POST /timetable/generate` (draft with problems, names resolved), `POST /timetable/apply`. Web: "Auto-generate" tab with
lessons-a-week per class, a teacher availability grid, draft summary, "try another arrangement" (new seed) and apply.
Tests: `packages/contracts/src/timetable.test.ts`, `apps/api/test/timetable-generate.test.ts`.

## Tally export (FR-FEE-13)

API (module `tally`, `tally.export`): `GET|PUT /tally/settings`, `GET /tally/summary`, `GET /tally/vouchers.xml?from&to`,
`GET /tally/masters.xml`. Web: `/tally` with ledger mapping, date range, totals, downloads and import steps.
Tests: `packages/contracts/src/tally.test.ts`, `apps/api/test/tally.test.ts`.

## Payment split by branch (FR-FEE-14)

`PUT /branches/:id/payment-account {accountId|null}` (`org.settings.manage`), `GET /fees/reports/settlement?from&to`
(`fees.configure`). Orders pass `linkedAccountId`; the Razorpay adapter turns it into an order transfer. Web: "Online fees
settle to" on the branches card, Settlement tab in fee reports. Test: `apps/api/test/payment-split.test.ts`.
Operations: create each branch's linked account in Razorpay Dashboard → Route (KYC per account) before entering it.

## Partners and referral codes (FR-BIL-09)

Platform API (`platform.billing.manage`): `GET|POST /platform/billing/partners`, `PUT /platform/billing/partners/:id`,
`GET /platform/billing/partners/:id/statement`, `POST /platform/billing/partners/:id/payout`; coupons accept `partnerId`;
signup accepts `referralCode`. Web: Partners card with statement and payout on /platform, partner on coupons, referral
field on /signup (pre-filled from `?ref=`). Test: `apps/api/test/partners.test.ts`.

## UDISE+ export (FR-RPT-02)

`GET /students/udise?classId`, `GET /students/udise/xlsx?classId`, `PUT /students/:id/udise` (`students.manage`); setting
`students.udiseMedium`. Web: `/students/udise` (readiness, most-missing fields, fill dialog, download), linked from the
missing-data page. Tests: `packages/contracts/src/udise.test.ts`, `apps/api/test/udise.test.ts`.

## Admission campaigns and SEO (FR-WEB-03, FR-WEB-04)

API: public `GET public/sites/:slug/campaigns/:campaign`; enquiries accept `marketingOptIn`, `campaign`, `utmSource`, `ref`;
staff (`website.manage`) `GET|POST /website/campaigns`, `PUT /website/campaigns/:id`, `POST /website/broadcasts/preview`,
`POST /website/broadcasts` (needs `confirmCredits`); parents `GET /me/referral`. Website settings add `googleBusinessUrl`
and `socialLinks`. Web: campaigns card on /website (funnel, editor, WhatsApp send with cost check), landing page
`/s/[slug]/c/[campaign]`, opt-in on enquiry forms, "Refer a family" on the parent home, `sitemap.xml`/`robots.txt` per site.
Tests: `apps/api/test/campaigns.test.ts`, WhatsApp inbound parsing in `packages/providers/src/adapters.test.ts`.

## Adding a language (FR-I18N-05)

Languages are data: `packages/i18n/messages/languages.json` plus `<code>.json`. `pnpm i18n:sync` generates the locale
lists for i18n and contracts and the database enum migration; `pnpm i18n:check` (CI) fails if they are stale. The web
language switch cycles through the declared languages; Accept-Language picks the first declared match. See `docs/i18n.md`.
