# smartSchool — Product Requirements Document (PRD)

**Version:** 1.1 (draft)  
**Date:** 2026-12-23  
**Owner:** Saurabh gupta (product owner)  
**Builders:** AI coding agents (Claude Code), reviewed by the product owner  
**Scope of v1:** CBSE-affiliated K-12 schools in India (single schools and multi-branch school groups). Colleges come later; the data model is designed so they can be added without a rewrite.

> Items marked **[ASSUMPTION]** are defaults chosen because the answer is not known yet. Each one is listed again in section 21 (Open questions). Change the assumption there and update the sections that cite it.

---

## 0. How to use this document (instructions for the coding agent)

You are building smartSchool from an empty repository. This PRD is the single source of truth for *what* to build and *why*. Follow these rules:

1. **Read sections 0, 11, 12, 13 and 17 fully before writing any code.** They define the stack, data model, API conventions and the build process.
2. **Build in the milestone order of section 18.** Do not start a milestone until the previous one's exit criteria pass.
3. **Every functional requirement has an ID** (for example `FR-FEE-07`). Reference the IDs in commit messages, PR titles, test names and code comments where useful.
4. **Every requirement has acceptance criteria.** Turn each one into at least one automated test before marking the requirement done.
5. **Never weaken the security rules in section 10.3** (tenant isolation, permission checks, audit logs). If a requirement seems to conflict with them, stop and ask the product owner.
6. **When this PRD is silent or ambiguous,** choose the simplest option that fits the rest of the document, record it in `docs/decisions/NNNN-title.md`, and mention it in the PR description.
7. **Keep `CLAUDE.md` up to date** (template in section 17.2) whenever you add a convention, command or module.
8. **Ask the product owner before:** adding a paid third-party service, changing pricing or plan entitlements, deleting data, changing an already-shipped database column, or deploying to production.

---

## 1. Summary

smartSchool is a cloud school-management platform (school ERP) for Indian private schools and school groups. It gives every person in a school — chairman, principal, office staff, accountant, teachers, non-teaching staff, parents and students — a dashboard built for their role and **one-tap control** over the work they own: marking attendance, collecting fees, approving requests, publishing results and messaging parents.

It makes money from (1) an annual per-student subscription with three plans, (2) paid add-ons, (3) messaging credits, and (4) a share of online fee payments processed through the platform (section 5).

**Why it can win:** the market is large and fragmented; most competitors either hide pricing behind sales calls and feel dated, or are cheap and basic. smartSchool competes on (a) a chairman's at-a-glance view of everything happening in their schools, (b) a full progress dashboard for every student, (c) role dashboards that show each person what needs doing today, (d) a WhatsApp-first parent experience, (e) a built-in school website and admissions marketing, so the school's public face and its management system are one product, and (f) transparent pricing with self-serve onboarding in one day. AI chat and analytics come in a later phase on top of this data.

**Success at 12 months after launch [ASSUMPTION]:** 50 paying schools, 25,000 students on the platform, ₹60 lakh annual recurring revenue (ARR), at least 60% of fee value collected online in active schools, and monthly churn below 1%.

---

## 2. Problem and market

### 2.1 Problem

- Principals and owners cannot see, in one place, today's attendance, fee collection, staff absence and pending approvals across their branches. They rely on phone calls, registers and Excel.
- Fee collection is the school's lifeline and is still largely manual: cash counters, handwritten receipts, chasing defaulters by phone.
- Teachers lose time to paper registers, mark sheets and report-card formatting.
- Parents get fragmented information through WhatsApp groups, diaries and notice boards, and cannot pay fees online easily.
- Compliance work keeps growing: APAAR student IDs for CBSE board registration, NEP-style holistic progress cards, and India's DPDP data-protection law.

### 2.2 Market size

- India had about **3.4 lakh private schools in 2024-25** (3,39,583, up from 3,31,108 the year before), with about **24.7 crore students** enrolled overall ([Careers360 on UDISE+ 2024-25](https://news.careers360.com/udise-plus-2024-2025-report-sharp-drop-sc-st-obc-enrolment-government-schools-5.9-lakh-education-ministry-data)). Private-unaided schools gained 5.8 lakh students that year while government schools lost enrolment.
- India crossed **1 crore teachers** in 2024-25 ([PIB, Ministry of Education](https://pib.gov.in/PressReleasePage.aspx?PRID=2161543)).
- **[ASSUMPTION] Serviceable market:** private schools with 300+ students that can pay for software, estimated at 1 to 1.5 lakh schools. At an average of 500 students and ₹150 per student per year, that is ₹750 to ₹1,125 crore a year in subscriptions alone, before payments and add-ons.

### 2.3 Regulatory and ecosystem facts that shape the product

| Fact | Effect on the product | Source |
| --- | --- | --- |
| DPDP Rules 2025 were notified on 14 Nov 2025; most obligations, including breach notification and children's-data rules, apply 18 months later (about May 2027). Penalties go up to ₹250 crore for weak security and ₹200 crore for failing to report a breach. | Security, breach response and consent features are core, not optional. | [Biometric Update](https://www.biometricupdate.com/202511/india-notifies-its-sweeping-digital-personal-data-protection-rules) |
| Schools are exempt from verifiable parental consent and from the tracking restrictions on children's data, but only for academic activities, safety and health of enrolled students. Transport tracking is allowed only during travel to and from school. | We act as the school's data processor. Any use of student data beyond school operations (for example marketing to parents) needs separate consent. Bus tracking stops outside trip windows. | [Storyboard18](https://www.storyboard18.com/digital/dpdp-rules-carve-out-key-exemptions-for-healthcare-providers-schools-and-childcare-services-processing-childrens-data-84208.htm) |
| CBSE requires APAAR IDs for board registration (LOC) from the 2026-27 session. | Student profile stores APAAR ID; reports show students missing it. | [Careers360](https://news.careers360.com/cbse-board-exams-apaar-id-class-9-11-loc-registration-2026-27-two-level-10-maths-social-science-2028) |
| WhatsApp Business moved to per-message pricing; in India, a utility message costs about ₹0.115 and a marketing message about ₹0.86, and utility messages inside the 24-hour window are charged from 1 Oct 2026. | Fee reminders and absence alerts are utility templates (cheap); promotional messages are restricted. Messaging is sold as credits with a margin. | [MyOperator](https://myoperator.com/blog/whatsapp-business-api-pricing-india-2026) |
| GST on SaaS is 18% and is usually billed on top of the subscription price. | Invoices must show GST; prices are quoted before GST. | [ProEMS pricing guide](https://www.proems.in/guides/school-erp-software-cost-india/) |

---

## 3. Competitors

| Competitor | Segment | Strengths | Weaknesses we can exploit | Pricing |
| --- | --- | --- | --- | --- |
| Entab CampusCare | Established CBSE schools, large groups; since 2000, 2,500+ schools | Longest track record, deep modules, AI question papers, GPS transport | Quote-only pricing, heavy and dated experience | Not published |
| MyClassboard | Broad; 3,200+ institutions | Very wide catalogue, AI paper generator | Many products licensed separately; complex | Not published |
| Edunext | Multi-branch CBSE groups, north India; 1,400+ schools | Long module list, RFID, face attendance | Modules priced separately | Not published |
| Fedena | Schools with IT staff; open-source roots | Public pricing, API, Tally integration, trial | Needs in-house IT; dated UI | US$999 to 1,699 a year |
| Vidyalaya | Residential campuses, school-and-college groups | On-premise option, 40+ modules | Older stack, quote-only | Not published |
| EduGradUP | Small state-board schools in the Hindi belt | Lowest price, 6 languages, offline Android app | Basic depth, limited support | ₹9,000 to ₹23,000 a year, flat |
| Vawsum, School Canvas, others | Regional and niche | Parent feeds, chatbots, open APIs | Small scale, quote-only | Mostly not published |
| Teachmint | Was a leading low-cost app | Large brand | Reportedly dropped its fee module to focus on classroom hardware | n/a |
| GrayQuest (fee fintech) | 6,500+ institutes | Fee EMIs and auto-debit for parents | Not a full ERP; potential partner | Financing model |

Sources: [Vawsum comparison 2026](https://vawsum.com/best-school-management-software-in-india/) (written by a competitor; treat claims as self-reported), [ProEMS pricing guide](https://www.proems.in/guides/school-erp-software-cost-india/), [Inc42 on GrayQuest](https://inc42.com/buzz/grayquest-bags-inr-80-cr-to-digitise-fee-collection-for-schools/amp).

**Published price points in the market** run from about ₹50 to ₹300 per student per year, with flat plans from about ₹9,000 a year and typical minimums around ₹12,000 a year ([ProEMS](https://www.proems.in/guides/school-erp-software-cost-india/)).

---

## 4. Positioning and differentiators

**Positioning statement:** For owners and principals of private schools in India who want to run their schools from their phone, smartSchool is the school ERP that shows every person what needs doing today and lets them do it in one tap — with fees collected online, parents informed on WhatsApp, and clear public pricing.

**Differentiators (each one must be visible in the product):**

1. **Chairman at a glance (the main selling point).** The owner opens the app and sees, for every branch, today's attendance, fee collection, staff absence, admissions, academic performance and anything needing their decision, with one tap to drill down. Built in R1 and deepened in R2.
2. **Student progress dashboard.** One screen per student tracking attendance, marks over time against the class average, homework completion, fee status and teacher remarks. Principals, class teachers and parents each see the parts their role allows (FR-DSH-06).
3. **Role dashboards with an action inbox (one-tap control).** Each role opens on its own numbers plus a list of pending actions it can complete inline.
4. **School website and admissions marketing in the same product.** Many schools pay for a separate custom website that has no link to their records. smartSchool gives each school a fast, mobile-friendly website built from its own data (about, facilities, gallery, notices, events, results highlights, fee and admission information). Its enquiry form feeds straight into admissions (section 8.22) [ASSUMPTION: this is what "marketing system" means; confirm].
5. **WhatsApp-first parents.** Absence alerts, fee reminders with a pay link, receipts, report cards and notices go to WhatsApp, with SMS fallback. Parents can pay without installing an app.
6. **AI-ready data (AI features later).** Clean, well-structured data and an analytics layer from day one, so a later release can add plain-language chat over school data, analytics and AI drafting (section 8.20).
7. **Transparent pricing and self-serve onboarding.** Public price page, 30-day free trial, setup wizard and Excel import so a school can go live in one day without a salesperson.
8. **Multi-branch command center.** School-group owners compare branches on fees, attendance, admissions and results.
9. **One responsive web app for every device.** No app store needed: the same web app works on phones, tablets and desktops, installs to the home screen as a PWA, and runs on low-cost Android phones and slow networks. Hindi plus English at launch.

**Frank market note:** the market is not empty. Section 3 lists established ERPs with thousands of schools each. Our opening is that most are dated, hide their prices, and sell back-office tools instead of an owner's view. Many smaller schools still run on paper and Excel, and those are the main target. Winning needs an excellent experience and distribution, not just features.

**What we will not do in v1:** on-premise installs, hardware sales (RFID/biometric devices are integrations, not products), custom development per school, colleges.

---

## 5. Business model and monetization

### 5.1 Revenue streams

| Stream | How it works | Target share of revenue at 12 months [ASSUMPTION] |
| --- | --- | --- |
| Subscription | Annual plan priced per enrolled student, billed yearly in advance, GST extra | 70% |
| Add-ons | Paid modules on top of a plan (transport GPS, admissions CRM, AI pack in a later release, branded app, Tally sync) | 12% |
| Messaging credits | WhatsApp and SMS sold in packs at a margin over provider cost | 8% |
| Payments | Share of the payment gateway fee on online fee collection, through the gateway's partner program, or a small convenience fee paid by the parent where the school opts in | 8% |
| Services | Paid data migration, on-site training, custom report-card templates | 2% |
| Fee financing referrals (later) | Referral fee from a fee-EMI partner when parents choose monthly payments | Phase 4 |

### 5.2 Plans [ASSUMPTION: starting prices only; validate with 10 school interviews]

**Everything in this section is configuration, not code** (FR-BIL-01): plan names, prices, minimums, included modules, limits, credits, add-ons and discounts are stored as data and editable by the platform admin. Build the billing engine flexibly and focus first on the product; pricing will change after pilots.

Prices are per enrolled student per year, before 18% GST. Minimum billing of 150 students per branch.

| | **Starter** ₹99 | **Growth** ₹179 | **Premium** ₹299 |
| --- | --- | --- | --- |
| Target | Small single schools | Most private schools | Large schools and groups |
| Students, academics, classes | Yes | Yes | Yes |
| Daily attendance + parent alerts | Yes | Yes | Yes |
| Fees: counter, online, receipts, reminders | Yes | Yes | Yes |
| Notices and calendar | Yes | Yes | Yes |
| Role dashboards | Basic | Full with action inbox | Full + branch comparison |
| Exams and report cards | No | Yes | Yes |
| Timetable, homework | No | Yes | Yes |
| Staff leave and attendance | No | Yes | Yes |
| Payroll | No | No | Yes |
| Multi-branch command center | No | No | Yes |
| School website | Basic template | Full, custom domain | Full, custom domain, multiple branch sites |
| AI features (later release) | No | Add-on | Add-on |
| Messaging credits included per year | 20 per student | 40 per student | 80 per student |
| Support | Email and chat | Chat + phone | Dedicated manager |

**Free tier ("Free for small schools"):** up to 100 students, Starter features, smartSchool branding on parent messages. It exists to win small schools and create referrals.

**Add-on prices [ASSUMPTION]:** Transport with live GPS ₹40 per transport student per year; Admissions CRM ₹15,000 per branch per year; AI pack ₹50 per student per year (later release); branded app (school's own name, icon and domain for the installable web app) ₹25,000 setup + ₹15,000 a year; Tally sync ₹10,000 a year.

**Discounts:** 10% for 2-year prepay; 15% for groups with 5+ branches; 20% founding-customer discount for the first 20 schools, locked for 2 years.

### 5.3 Unit economics example [ASSUMPTION]

A 600-student school on Growth: 600 × ₹179 = ₹1,07,400 a year subscription. Add transport for 200 students (₹8,000) and payment share on ₹1.8 crore of fees with 50% collected online (about ₹0.1% net = ₹9,000). Total about ₹1.24 lakh a year. Infrastructure and messaging cost about ₹15,000 a year for this school, so gross margin is about 85%.

### 5.4 Billing requirements (the product must bill itself)

The platform needs its own billing system so the business can run without manual invoicing. See `FR-BIL-*` in section 8.15.

### 5.5 Go-to-market

1. **Founding customers (months 1 to 4):** 3 pilot schools in one city, free for the pilot term, in exchange for weekly feedback and a case study.
2. **Self-serve funnel:** SEO pages on fee management, attendance apps and report cards; free tier; 30-day trial; in-app onboarding.
3. **Referral program:** a school that refers another gets 2 months free; parents see "Powered by smartSchool" on receipts.
4. **Channel partners:** local school-supply vendors and education consultants earn 15% of first-year subscription.
5. **Season timing:** sell in January to March so schools go live for the April academic year; fee-reminder features matter most in April, July and October.

---

## 6. Users, personas and roles

### 6.1 Personas

| Persona | Who | Device | What they want in one tap |
| --- | --- | --- | --- |
| Chairman / owner | Owns 1 to 10 branches, rarely at a desk | Phone | Money collected today, which branch needs attention, approve big decisions |
| Principal | Runs one branch | Phone + laptop | Who is absent, what needs approval, publish results, message everyone |
| Office admin | Front office, admissions, records | Desktop | Admit students, issue certificates, update records fast |
| Accountant | Fee counter and accounts | Desktop | Collect fee and print receipt in 20 seconds, see dues, close the day |
| Teacher | Class or subject teacher | Low-cost Android phone | Mark attendance, post homework, enter marks, reply to parents |
| Non-teaching staff | Drivers, peons, lab and library staff | Phone | Apply leave, see payslip, see assigned tasks |
| Parent | Often has 2 children, sometimes in different branches | Phone, WhatsApp | Know the child reached school, pay fees, see homework and results |
| Student | Class 6 to 12 | Phone (shared) | Timetable, homework, results |
| Platform admin (us) | smartSchool support and operations | Laptop | Onboard schools, manage plans, help users safely |

### 6.2 Roles and scopes

A **role** is a named bundle of permissions. A **membership** gives a user a role inside a scope.

| System role | Scope | Notes |
| --- | --- | --- |
| `platform_admin` | Whole platform | Internal only. Can impersonate with an audit trail. |
| `owner` (Chairman / Trustee) | Organization (all branches) | Can also be limited to selected branches. |
| `principal` | Branch | |
| `branch_admin` | Branch | Office staff. |
| `accountant` | Branch | |
| `teacher` | Branch, further limited to assigned sections and subjects | Class teacher flag per section. |
| `staff` | Branch, self only | Non-teaching. |
| `parent` | Own linked students only | Can span branches and organizations. |
| `student` | Self only | |

Schools can copy a system role and edit its permissions to create custom roles (for example "Transport incharge"). System roles cannot be edited directly.

### 6.3 Permission matrix (default system roles)

Permissions are named `module.action`. `O` = whole organization, `B` = own branch, `A` = assigned sections only, `S` = self or own children only, `-` = none.

| Permission | owner | principal | branch_admin | accountant | teacher | staff | parent | student |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `dashboard.view` | O | B | B | B | A | S | S | S |
| `org.settings.manage` | O | - | - | - | - | - | - | - |
| `branch.settings.manage` | O | B | B | - | - | - | - | - |
| `users.manage` | O | B | B | - | - | - | - | - |
| `roles.manage` | O | B | - | - | - | - | - | - |
| `academics.manage` | O | B | B | - | - | - | - | - |
| `students.view` | O | B | B | B | A | - | S | S |
| `students.manage` | O | B | B | - | - | - | - | - |
| `admissions.manage` | O | B | B | - | - | - | - | - |
| `certificates.issue` | O | B | B | - | - | - | - | - |
| `attendance.mark` | - | B | B | - | A | - | - | - |
| `attendance.view` | O | B | B | - | A | S | S | S |
| `leave.student.approve` | - | B | - | - | A | - | - | - |
| `fees.configure` | O | B | - | B | - | - | - | - |
| `fees.collect` | - | B | - | B | - | - | - | - |
| `fees.view` | O | B | B | B | - | - | S | S |
| `fees.concession.request` | - | B | B | B | - | - | - | - |
| `fees.concession.approve` | O | B | - | - | - | - | - | - |
| `fees.refund` | O | B | - | - | - | - | - | - |
| `fees.pay_online` | - | - | - | - | - | - | S | - |
| `exams.configure` | O | B | B | - | - | - | - | - |
| `marks.enter` | - | B | - | - | A | - | - | - |
| `results.publish` | O | B | - | - | - | - | - | - |
| `results.view` | O | B | B | - | A | - | S | S |
| `timetable.manage` | - | B | B | - | - | - | - | - |
| `homework.manage` | - | B | - | - | A | - | - | - |
| `homework.view` | - | B | B | - | A | - | S | S |
| `notices.send` | O | B | B | - | A | - | - | - |
| `messages.parent_teacher` | - | B | - | - | A | - | S | - |
| `staff.manage` | O | B | B | - | - | - | - | - |
| `leave.staff.apply` | - | B | B | B | S | S | - | - |
| `leave.staff.approve` | O | B | - | - | - | - | - | - |
| `payroll.manage` | O | - | - | B | - | - | - | - |
| `payslips.view` | O | B | - | B | S | S | - | - |
| `transport.manage` | O | B | B | - | - | - | - | - |
| `transport.track` | O | B | B | - | - | - | S | S |
| `reports.view` | O | B | B | B | A | - | - | - |
| `audit.view` | O | B | - | - | - | - | - | - |
| `billing.manage` | O | - | - | - | - | - | - | - |
| `website.manage` | O | B | B | - | - | - | - | - |
| `ai.ask` (R4) | O | B | B | B | A | - | - | - |

---

## 7. Scope by release

| Release | Goal | Modules |
| --- | --- | --- |
| **R1 — Pilot MVP** | 3 pilot schools run daily operations | Platform foundation, onboarding, academics setup, students and guardians, staff directory, daily attendance, fees (configure, collect, online pay, reminders, receipts), notices and calendar, messaging (WhatsApp/SMS), role dashboards and action inbox (including the chairman view), parent web app (PWA), audit log, English + Hindi across the whole app |
| **R2 — Commercial launch** | Sell to new schools without hand-holding | Exams and report cards (CBSE/state templates, HPC-style), timetable, homework, staff attendance and leave, certificates, subscription billing and plans, self-serve signup and trial, installable web app (PWA) with push notifications, reports and exports, admissions enquiries, student progress dashboard, multi-branch command center, school website |
| **R3 — Differentiate and expand revenue** | Raise revenue per school | Optional modules each school switches on: transport with live GPS, payroll, library; admissions CRM, period-wise attendance, branded app, Tally export, student login extensions |
| **R4 — AI and expansion** | AI and new segments | AI chat over school data, AI analytics and insights, AI drafting (remarks, notices, question papers), parent WhatsApp assistant, colleges, hostel, inventory, fee financing partner, open API |

**Out of scope for R1 to R3:** colleges and universities, on-premise deployment, LMS video hosting, online exam proctoring, hardware sales, accounting ledger beyond fee income.

---

## 8. Functional requirements

Format: **ID — requirement (release).** *Acceptance:* the testable conditions. "Branch" means one school campus; "organization" means the school group that owns one or more branches.

### 8.1 Organizations, branches and academic years (`TEN`)

- **FR-TEN-01 — Organization and branches (R1).** An organization has one or more branches. Each branch has name, code, address, board (CBSE, ICSE, State, IB, Cambridge, Other), `institution_type` (`school` now; `college` reserved), logo, contact details, timezone (default Asia/Kolkata), currency (INR), and settings JSON. *Acceptance:* create, edit and archive branch; archived branch data is read-only; `institution_type` other than `school` is rejected in R1–R3.
- **FR-TEN-02 — Academic years (R1).** Each branch has academic years with start and end dates (default April to March). Exactly one is current. *Acceptance:* cannot have two current years; closing a year locks its attendance, fees and marks for editing except by `owner` with an audit entry.
- **FR-TEN-03 — Year rollover (R2).** A wizard promotes students to the next class, carries forward unpaid dues as arrears, copies class/section/subject structure and fee structures to the new year. *Acceptance:* dry-run preview shows counts; rollover is one transaction; students marked "detained" stay in their class.
- **FR-TEN-04 — Holidays and working days (R1).** Branch calendar with holidays, working Saturdays and events. *Acceptance:* attendance cannot be marked on a holiday; attendance percentage excludes holidays.
- **FR-TEN-05 — Module entitlements and switches (R1).** A module is available to a branch only if its plan or add-ons include it (section 8.15), and the school can then switch each optional module on or off in branch settings (for example transport, library, hostel, payroll, homework, period-wise attendance). Switching a module off hides it but keeps its data. *Acceptance:* API returns 402 `MODULE_NOT_IN_PLAN` when not entitled and 403 `MODULE_DISABLED` when switched off; menus, dashboards, notifications and reports hide disabled modules.
- **FR-TEN-06 — Settings framework (R1).** All school rules (fees, attendance mode, grading, message timings, student login, required fields) live in a typed, versioned settings system with defaults at platform, organization and branch level (branch overrides organization, which overrides platform). Each setting has a schema, a default, a description and a UI control. *Acceptance:* adding a new setting needs no database migration; every change is audited; settings screens group options and explain each one in plain language.
- **FR-TEN-07 — Configurable required fields (R1).** For key forms (student admission, guardian, staff, enquiry, fee structure), the school chooses which optional fields are required, hidden or shown. A small set of system fields is always required. *Acceptance:* validation on web and API follows the branch's field configuration.

### 8.2 Authentication and accounts (`AUTH`)

- **FR-AUTH-01 — One person, one account (R1).** A user is identified by mobile number (primary) and optionally email. One account can hold many memberships (for example teacher in branch A and parent of a child in branch B). *Acceptance:* adding an existing mobile number links to the existing user instead of creating a duplicate.
- **FR-AUTH-02 — Login methods (R1).** Staff: mobile or email + password, or mobile OTP. Parents and students: mobile OTP only (6 digits, 5-minute expiry, 3 attempts, 5 sends per hour). *Acceptance:* rate limits enforced; OTPs stored only as hashes.
- **FR-AUTH-03 — Context switch (R1).** After login, a user with several memberships picks organization, branch and role; the app remembers the last choice. Parents see a child switcher instead. *Acceptance:* every API request carries the active membership; switching does not require re-login.
- **FR-AUTH-04 — Sessions (R1).** Short-lived access token (15 min) and rotating refresh token (30 days, 90 days for parents on mobile). "Log out of all devices" revokes all refresh tokens. *Acceptance:* reused refresh token revokes the whole token family.
- **FR-AUTH-05 — Password policy (R1).** Minimum 8 characters, checked against a common-password list; Argon2id hashing; reset by OTP to mobile or link to email. *Acceptance:* reset invalidates all sessions.
- **FR-AUTH-06 — Two-factor for sensitive roles (R2).** `owner`, `principal`, `accountant` and `platform_admin` can enable OTP as second factor; `platform_admin` must. *Acceptance:* enforced at login.
- **FR-AUTH-08 — Student login policy (R2).** Parents are the primary users for all classes. Student login is off by default and a school can turn it on for chosen classes (recommended from class 6; default classes 9 to 12 when enabled). Student accounts use their own mobile number if they have one, or a username and password created by the school with parent visibility. Students see only their own timetable, homework, submissions, results and notices; no messaging with teachers unless the school enables it. *Acceptance:* toggle per class in settings; parent can see when their child last logged in.
- **FR-AUTH-07 — Invitations (R1).** Admins invite staff by mobile; the invitee gets a WhatsApp/SMS link to set up the account. Parents are created from student records and activated on first OTP login. *Acceptance:* invitation expires in 7 days and can be resent.

### 8.3 Onboarding and setup (`ONB`)

- **FR-ONB-01 — Self-serve signup (R2).** A school signs up with name, city, board, student count and admin mobile; gets a 30-day trial of Growth. *Acceptance:* signup to first dashboard in under 3 minutes; trial end date shown in the app.
- **FR-ONB-02 — Setup wizard (R1).** Steps: branch details → academic year → classes and sections → subjects → staff → students → fee structure → invite parents. Progress saved per step; each step can be skipped and resumed. *Acceptance:* a checklist widget on the admin dashboard shows remaining steps.
- **FR-ONB-03 — Excel import (R1).** Download templates and upload `.xlsx`/`.csv` for staff, students with guardians, and opening fee balances. Validate every row, show errors per row and cell, import valid rows only on confirmation. *Acceptance:* 2,000 students import in under 60 seconds; duplicate admission numbers rejected; the import can be undone within 24 hours.
- **FR-ONB-04 — Demo data (R1).** A one-click demo school with realistic data for sales demos and agent testing. *Acceptance:* demo data lives in a separate organization flagged `is_demo` and is excluded from all business metrics.

### 8.4 Academics setup (`ACA`)

- **FR-ACA-01 — Classes and sections (R1).** Classes (Nursery, LKG, UKG, 1 to 12) with sections (A, B, ...), capacity, class teacher, and stream for 11–12 (Science, Commerce, Humanities). *Acceptance:* a section belongs to one class and one academic year.
- **FR-ACA-02 — Subjects (R1).** Subject master with code and type (scholastic, co-scholastic, optional/elective). Map subjects to classes, and teachers to section-subjects. *Acceptance:* a teacher's scope `A` is computed from these assignments.
- **FR-ACA-03 — Houses and clubs (R3).** Optional student groups for events. *Acceptance:* can target notices to a house.

### 8.5 Students and guardians (`STU`)

- **FR-STU-01 — Student profile (R1).** Admission number (unique per branch), roll number (per section per year), name, date of birth, gender, photo, blood group, address, category, religion (optional), Aadhaar last 4 digits only (optional), APAAR ID, PEN (UDISE+ student ID), previous school, medical notes, documents. *Acceptance:* full Aadhaar numbers are never stored; profile completeness shown as a percentage.
- **FR-STU-02 — Guardians (R1).** Each student has 1 to 4 guardians with relation, name, mobile, email, occupation, and flags `is_primary`, `can_pickup`, `receives_messages`. A guardian links to a user account. *Acceptance:* one guardian can be linked to several students (siblings), even across branches of the same or different organizations.
- **FR-STU-03 — Enrolment history (R1).** Enrolment record per student per academic year (class, section, roll number, status: active, left, transferred, detained, passed out). *Acceptance:* past years remain viewable after promotion.
- **FR-STU-04 — Search (R1).** Global search by name, admission number, guardian mobile or roll number returns results in under 300 ms for 5,000 students. *Acceptance:* results respect role scope.
- **FR-STU-05 — Documents (R1).** Upload birth certificate, transfer certificate, photos and others (PDF/JPG/PNG, up to 10 MB). *Acceptance:* files stored privately, served only through signed URLs that expire in 10 minutes.
- **FR-STU-06 — Leaving (R1).** Mark student as left with date and reason; blocks future fee invoices; dues remain. *Acceptance:* left students hidden from attendance lists.
- **FR-STU-07 — Missing-data report (R2).** List students missing APAAR ID, PEN, photo or guardian mobile. *Acceptance:* export to Excel.

### 8.6 Admissions (`ADM`)

- **FR-ADM-01 — Enquiries (R2).** Capture enquiries from a public web form (embeddable on the school's website), walk-ins and phone; fields: child name, class sought, guardian, mobile, source. *Acceptance:* new enquiry triggers WhatsApp acknowledgement and appears in the admin's inbox.
- **FR-ADM-02 — Pipeline (R3, Admissions CRM add-on).** Stages: enquiry → visit scheduled → application → test/interview → offer → admitted / lost, with follow-up reminders and source-wise conversion report. *Acceptance:* kanban view; drag to change stage; stage history kept.
- **FR-ADM-03 — Online application and fee (R3).** Parents fill an application and pay a registration fee online. *Acceptance:* paid application creates a draft student on approval.
- **FR-ADM-04 — Admit (R1).** Convert an enquiry or create directly; generates admission number from a branch pattern (for example `{BRANCH}/{YEAR}/{SEQ}`). *Acceptance:* sequence never repeats within a branch, even under concurrent requests.

### 8.7 Staff (`STF`)

- **FR-STF-01 — Staff profile (R1).** Employee ID, name, mobile, email, designation, department, type (teaching, non-teaching), joining date, qualifications, documents, bank details (for payroll; encrypted). *Acceptance:* bank account fields encrypted at rest at field level and masked in UI except for `payroll.manage`.
- **FR-STF-02 — Staff attendance (R2).** Self check-in from phone with geofence (branch radius, default 200 m) or bulk marking by admin; biometric device CSV import. *Acceptance:* check-in outside geofence is flagged, not blocked.
- **FR-STF-03 — Staff leave (R2).** Leave types and yearly quotas (CL, SL, EL, LWP), apply, approve/reject with comment, balance. *Acceptance:* approving a teacher's leave creates "needs substitute" items for that teacher's periods (if timetable enabled).
- **FR-STF-04 — Substitute assignment (R2).** Principal sees free teachers for each uncovered period and assigns in one tap; the substitute is notified. *Acceptance:* no teacher double-booked.

### 8.8 Student attendance (`ATT`)

- **FR-ATT-00 — Attendance modes (R1 model, R3 UI).** Each branch (or class) chooses an attendance mode in settings: `daily` (default, once a day by the class teacher), `twice_daily` (morning and afternoon) or `period_wise` (each subject teacher per period, needs timetable). The data model supports all modes from R1 (`attendance_sessions` keyed by section, date and optional period); R1 ships the daily UI; period-wise UI ships in R3. Daily percentage for period-wise mode follows a school rule (for example present if present in at least half the periods). *Acceptance:* switching mode applies from a chosen date and never rewrites past records.
- **FR-ATT-01 — Daily attendance (R1).** Class teacher marks a section once a day: everyone starts "present", teacher taps absentees; statuses: present, absent, late, half-day, on leave. *Acceptance:* a 40-student section can be marked in under 30 seconds on a low-end Android phone; save works on a 2G-speed connection (payload under 5 KB).
- **FR-ATT-02 — Offline marking (R2).** Attendance screen works offline and syncs later. *Acceptance:* conflicting edits resolved by last-write-wins with an audit entry.
- **FR-ATT-03 — Absence alert (R1).** When attendance is saved, guardians of absent students get a WhatsApp utility message (SMS fallback after 10 minutes if undelivered). *Acceptance:* alert sent within 5 minutes; editing an absent to present within 15 minutes sends a correction message.
- **FR-ATT-04 — Edit window (R1).** Teachers can edit the same day; later edits need `principal`. *Acceptance:* all edits audited.
- **FR-ATT-05 — Student leave requests (R1).** Parent applies leave for dates with a reason (and optional attachment); class teacher approves; approved days auto-mark "on leave". *Acceptance:* appears in class teacher's action inbox.
- **FR-ATT-06 — Reports (R1).** Daily summary per branch and section, monthly register (printable), student attendance percentage, chronic absentee list (below a configurable threshold, default 75%). *Acceptance:* monthly register matches the government register format for the branch's board [ASSUMPTION: a generic format first].
- **FR-ATT-07 — Not-marked alert (R1).** If a section is not marked by a configurable time (default 10:30), the class teacher gets a reminder and the principal sees it on the dashboard. *Acceptance:* no reminder on holidays.

### 8.9 Fees (`FEE`)

Money is stored as integer paise. All fee operations are idempotent and audited.

- **FR-FEE-00 — Fee setup experience (R1).** Fee rules are flexible but setup must feel simple. A guided wizard starts from presets ("Quarterly CBSE day school", "Monthly fees", "Term-wise"), asks only the needed questions, marks required and optional choices clearly, and shows a live preview of what a sample student in each class will pay and when. A simulator lets the accountant test a fine or concession before saving. *Acceptance:* a typical school sets up its full fee structure in under 15 minutes in usability testing; every rule can be edited later without losing history.
- **FR-FEE-01 — Fee heads (R1).** Tuition, admission, annual, transport, exam, lab, activity, late fine, other; each with GST applicability (school tuition is normally exempt). *Acceptance:* heads are per branch.
- **FR-FEE-02 — Fee structures (R1).** Per class (and optionally per category such as new/old student, staff ward), a structure lists heads, amounts and an installment plan (monthly, quarterly, term-wise, annual) with due dates. *Acceptance:* changing a structure after invoices exist asks whether to apply to future installments only.
- **FR-FEE-03 — Student fee plan and invoices (R1).** Assigning a structure creates one invoice per installment per student. Invoices have number, due date, lines, concessions, fine, paid, balance and status (due, partially paid, paid, overdue, waived, cancelled). *Acceptance:* invoice numbers are sequential per branch per year without gaps.
- **FR-FEE-04 — Concessions (R1).** Types: sibling, staff ward, merit, need-based, custom; percentage or fixed; on chosen heads. Requested by accountant/admin, approved by principal (or owner above a configurable amount). *Acceptance:* concession applies only after approval; approval appears in approver's action inbox with one-tap approve/reject.
- **FR-FEE-05 — Late fine (R1).** Rules per branch: fixed per day, fixed per installment, or slab; grace days; cap. *Acceptance:* fine computed daily by a job; accountant can waive with reason (audited).
- **FR-FEE-06 — Counter collection (R1).** Search student → see all dues → select installments (oldest first by default) → choose mode (cash, cheque, UPI at counter, card, bank transfer, DD) → print/WhatsApp receipt. *Acceptance:* collecting a fee and printing a receipt takes under 20 seconds for a trained user; partial payments allowed; cheque has states (received, deposited, cleared, bounced); bounced cheque reopens the dues and adds a configurable charge.
- **FR-FEE-07 — Online payment (R1).** Parents pay from the parent app or a WhatsApp pay link via the payment gateway (UPI, cards, net banking, wallets). Payment marked paid only on verified webhook (signature checked), never from the browser redirect alone. *Acceptance:* webhook handling is idempotent; daily reconciliation job matches gateway settlements to payments and flags mismatches.
- **FR-FEE-08 — Receipts (R1).** PDF receipt with school logo, receipt number, student, lines, mode, amount in words, and a QR code to verify authenticity on a public page. *Acceptance:* receipt sent to primary guardian on WhatsApp within 2 minutes of payment.
- **FR-FEE-09 — Reminders (R1).** Automatic reminders N days before due, on due date and every M days after (defaults 3, 0, 7), with a pay link; manual bulk reminder to defaulters from the dashboard. *Acceptance:* no reminder to a guardian whose invoice is paid; quiet hours 21:00–08:00.
- **FR-FEE-10 — Refunds and adjustments (R2).** Refund (with approval) and credit notes. *Acceptance:* refunds through the gateway for online payments, manual for others; all audited.
- **FR-FEE-11 — Day close (R1).** Accountant closes the day: system shows totals by mode; cash count entered; differences recorded. *Acceptance:* closed day's receipts cannot be cancelled without principal approval.
- **FR-FEE-12 — Reports (R1).** Collection by day/mode/head/class, outstanding dues by class, defaulter list with ageing (0–30, 31–60, 61–90, 90+ days), concession report. *Acceptance:* export to Excel and PDF.
- **FR-FEE-13 — Tally export (R3 add-on).** Export daily collections as Tally-compatible XML vouchers. *Acceptance:* imports into Tally without manual editing [ASSUMPTION: Tally Prime].
- **FR-FEE-14 — Payment split for groups (R3).** Organizations with branch-level bank accounts route online payments to the right account (gateway route/split feature). *Acceptance:* settlement report per branch.

### 8.10 Communication (`COM`)

- **FR-COM-01 — Notices (R1).** Create a notice (title, rich text, attachments) targeted at: whole branch, classes, sections, houses, roles, staff departments, or individuals; channels: in-app, WhatsApp, SMS, email; schedule for later. *Acceptance:* delivery and read stats per notice; targeting respects sender's scope (a teacher can only target their sections).
- **FR-COM-02 — Messaging providers (R1).** Abstraction over WhatsApp Business Platform (via Meta Cloud API or a BSP) and SMS (DLT-registered templates). Templates managed per message type and language. *Acceptance:* provider can be switched by configuration; every message logged with cost.
- **FR-COM-03 — Messaging credits (R1).** Each branch has a credit balance; each WhatsApp utility message costs 1 credit, SMS 1 credit per 160 chars, marketing-category message 8 credits [ASSUMPTION]. Plan includes a yearly allowance; extra packs purchased in-app. *Acceptance:* at 10% balance the admin is alerted; at zero, only critical messages (OTP, payment receipts) continue and are billed as overage.
- **FR-COM-04 — Parent–teacher chat (R2).** One-to-one chat between a guardian and a teacher of their child, within configurable hours (default 08:00–18:00 on working days); teachers can disable. *Acceptance:* principal can view chats on a complaint (audited); no phone numbers exposed to either side.
- **FR-COM-05 — Calendar (R1).** Branch calendar of holidays, exams, events, PTMs, visible to all roles. *Acceptance:* events can notify targeted groups.
- **FR-COM-06 — Emergency broadcast (R1).** Owner or principal sends an urgent message to all guardians and staff via every channel at once, bypassing quiet hours. *Acceptance:* requires a confirmation step; delivered to 2,000 recipients within 5 minutes.
- **FR-COM-07 — Feedback and complaints (R2).** Parents raise a ticket by category; routed to admin; status tracked. *Acceptance:* SLA timer and escalation to principal after 48 hours.
- **FR-COM-08 — Language (R1).** Templates and UI in English and Hindi; per-guardian preferred language. *Acceptance:* message sent in the guardian's language when a template exists in it.

### 8.11 Dashboards and the action inbox (`DSH`) — "one-tap control"

- **FR-DSH-01 — Role home screens (R1).** Each role opens on a home screen with the tiles below, scoped to its membership, refreshed at least every 5 minutes. *Acceptance:* home screen loads in under 2 seconds on a 4G phone.

| Role | Tiles |
| --- | --- |
| Owner | Today's fee collection (all branches and per branch), outstanding dues, today's student attendance %, staff absent, new admissions this month, pending approvals count, alerts |
| Principal | Attendance by section (marked/not marked, %), teachers absent and uncovered periods, today's collection, defaulters count, pending approvals, upcoming events and exams |
| Branch admin | Setup checklist, enquiries, pending certificates, students with missing data |
| Accountant | Collected today by mode, dues this week, overdue count, concessions awaiting approval, cheques to deposit |
| Teacher | Today's timetable, sections to mark, homework to review, marks entry due, unread parent messages |
| Staff | Own attendance, leave balance, latest payslip |
| Parent | Per child: today's attendance, fee due and pay button, today's homework, latest notice, upcoming exam, bus status |
| Student | Timetable, homework, latest results |

- **FR-DSH-02 — Action inbox (R1).** A single list of items awaiting the user's action, each actionable inline in one tap with optional comment: concession approvals, student leave approvals, staff leave approvals, refund approvals, result publish requests, attendance not marked, uncovered periods, certificate requests. *Acceptance:* inbox count badge; actions complete without leaving the inbox; each action audited.
- **FR-DSH-03 — Quick actions (R1).** Floating quick-action menu per role (for example teacher: mark attendance, post homework; accountant: collect fee). *Acceptance:* each quick action reachable in one tap from any screen.
- **FR-DSH-04 — Daily digest (R2).** Owner and principal receive a WhatsApp/email summary at a chosen time (default 19:00): collection, attendance, absentees, approvals pending. *Acceptance:* can unsubscribe.
- **FR-DSH-05 — Branch comparison (R2, Premium).** Owner compares branches over a date range on collection rate, attendance, admissions, results and staff absence. *Acceptance:* sortable table and trend chart; export.
- **FR-DSH-06 — Student progress dashboard (R2; attendance and fee parts in R1).** One page per student: attendance trend and percentage, marks per exam and subject with class average and trend, homework completion rate, fee status, remarks and achievements, and early-warning flags (falling marks, attendance below threshold, overdue fees). Class and section views list students sorted by risk. *Acceptance:* each role sees only the parts it is allowed (for example accountant sees fees, not marks); loads in under 2 seconds.
- **FR-DSH-07 — Chairman analytics (R2).** Trend views for the owner over weeks, months and years: collection rate, dues ageing, attendance, admissions funnel, results by class and subject, teacher activity (attendance marked on time, homework posted, marks submitted on time). *Acceptance:* every number drills down to the list behind it.

### 8.12 Exams and report cards (`EXM`)

- **FR-EXM-01 — Assessment structure (R2).** Configurable per class: terms, exams within terms (for example PT1, Half-yearly, PT2, Annual), subjects, max marks, weightage, and grading scale. Presets for CBSE classes 1–8, 9–10 and 11–12 first; state-board presets later [ASSUMPTION: exact CBSE formats to be confirmed with pilot schools]. *Acceptance:* preset can be copied and edited.
- **FR-EXM-02 — Exam schedule (R2).** Date sheet per class; published to parents. *Acceptance:* clash detection for a class.
- **FR-EXM-03 — Marks entry (R2).** Teacher enters marks per section-subject in a spreadsheet-like grid with keyboard navigation; absent/exempt codes; save drafts; submit locks entry. *Acceptance:* values above max rejected; principal can unlock (audited).
- **FR-EXM-04 — Co-scholastic and holistic assessment (R2).** Grades for co-scholastic areas and descriptive teacher remarks; support for holistic progress card sections (self-assessment, peer feedback) as optional blocks. *Acceptance:* blocks configurable per class.
- **FR-EXM-05 — Report cards (R2).** Template engine for report-card PDFs with school branding; built-in templates for presets; generate for a section in one action. *Acceptance:* 40 report cards generate in under 60 seconds in a background job.
- **FR-EXM-06 — Publish (R2).** Principal publishes results per class with one tap; parents notified with a download link. Optional rule: hold results for students with dues [ASSUMPTION: off by default; school decides]. *Acceptance:* unpublish possible within 24 hours.
- **FR-EXM-07 — Analysis (R2).** Subject averages, toppers, grade distribution, section comparison, student trend. *Acceptance:* charts and export.
- **FR-EXM-08 — AI remarks (R4).** Draft a remark per student from marks, attendance and teacher notes; teacher edits and approves. *Acceptance:* AI never publishes without teacher approval; drafts are not sent outside our AI provider.

### 8.13 Timetable and homework (`TTB`, `HW`)

- **FR-TTB-01 — Periods and timetable (R2).** Define bell schedule; build weekly timetable per section with drag-and-drop; clash checks for teacher and room. *Acceptance:* teacher's personal timetable derived automatically.
- **FR-TTB-02 — Auto-generate (R3).** Generate a draft timetable from subject-period counts and teacher availability. *Acceptance:* produces a clash-free draft or explains what blocks it.
- **FR-HW-01 — Homework (R2).** Teacher posts homework per section-subject with text, attachments and due date; parents and students see it. *Acceptance:* notification to guardians in one daily digest, not one per homework [ASSUMPTION].
- **FR-HW-02 — Submissions (R2).** Students upload photos/PDF; teacher marks checked with remarks. *Acceptance:* teacher sees submitted/not submitted list.

### 8.14 Transport (`TRN`) — R3, optional module (switched on per school)

- **FR-TRN-01 — Routes, stops, vehicles (R3).** Vehicles with registration, capacity, driver and attendant; routes with ordered stops and times; students mapped to pickup and drop stops; transport fee by stop distance slab. *Acceptance:* capacity warnings.
- **FR-TRN-02 — Live tracking (R3).** Driver or attendant app shares location during a trip; parents see the bus on a map and get "bus is 10 minutes away" alerts. *Acceptance:* tracking only between trip start and trip end (DPDP condition in section 2.3); location history kept 30 days.
- **FR-TRN-03 — Boarding log (R3).** Attendant marks each student boarded/dropped; parents notified. *Acceptance:* works offline.

### 8.15 Subscription billing for smartSchool itself (`BIL`)

- **FR-BIL-01 — Plans and add-ons catalogue (R2).** Plans and add-ons from section 5.2 stored as data (not code) with prices, entitlements (modules, limits, included credits) and validity. *Acceptance:* platform admin can change prices for new subscriptions without a deploy.
- **FR-BIL-02 — Subscriptions (R2).** One subscription per organization with line items per branch; billed annually on student count at the start of term; mid-year additions billed pro-rata monthly when active students exceed billed count by 5%. *Acceptance:* billed student count = active enrolments on the billing date.
- **FR-BIL-03 — Trials (R2).** 30-day trial of Growth; reminders at days 20, 27 and 30; after expiry, read-only mode for 15 days, then data retained 90 days before deletion with notice. *Acceptance:* converting during trial keeps all data.
- **FR-BIL-04 — Invoices and GST (R2).** Tax invoices with our GSTIN, school's GSTIN if any, HSN/SAC code, CGST/SGST or IGST by state. *Acceptance:* invoice PDF and e-mail; numbering sequential per financial year.
- **FR-BIL-05 — Online payment of subscription (R2).** Pay by UPI, card, net banking or bank transfer; auto-renew with e-mandate for those who opt in. *Acceptance:* failed renewal has a 15-day grace period with reminders.
- **FR-BIL-06 — Credit packs (R2).** Buy messaging credits in packs (for example 5,000 / 25,000 / 100,000) in-app. *Acceptance:* credits added after payment webhook.
- **FR-BIL-07 — Entitlement enforcement (R1 basic, R2 full).** Middleware checks module entitlement on every request; UI shows an upgrade prompt for locked features. *Acceptance:* see FR-TEN-05.
- **FR-BIL-08 — Revenue dashboard (R2, platform admin).** MRR/ARR, new, expansion, churn, trials, conversion, credits sold, payment volume share. *Acceptance:* daily snapshot table.
- **FR-BIL-09 — Referral and partner codes (R3).** Codes that apply discounts and attribute commissions to partners. *Acceptance:* partner payout report.

### 8.16 Payroll (`PAY`) — R3, optional module, Premium

- **FR-PAY-01 — Salary structures (R3).** Components (basic, DA, HRA, allowances), deductions (PF, ESI, professional tax, TDS, loan EMI, leave without pay). *Acceptance:* computation rules configurable per branch.
- **FR-PAY-02 — Monthly run (R3).** Compute from attendance and leave; review; lock; generate payslips; bank transfer file (CSV in bank format). *Acceptance:* locked run is immutable; corrections through arrears next month.
- **FR-PAY-03 — Payslips (R3).** Staff see and download payslips in the app. *Acceptance:* visible only to self and `payroll.manage`.

### 8.17 Library (`LIB`) — R3, optional module

- **FR-LIB-01 — Catalogue, issue and return with barcode or ISBN lookup, due dates, fines, overdue reminders.** *Acceptance:* issue in under 10 seconds with a barcode scanner (keyboard input).

### 8.18 Certificates (`CRT`)

- **FR-CRT-01 — Templates (R1).** Transfer certificate, bonafide, character, fee certificate (for income-tax), with school branding and serial numbers. *Acceptance:* TC can only be issued when the student is marked left and dues are cleared or waived (configurable).
- **FR-CRT-02 — Requests (R2).** Parents request a certificate in-app; it appears in the admin's action inbox. *Acceptance:* issued certificate delivered as PDF to the parent.
- **FR-CRT-03 — ID cards (R2).** Generate printable ID cards (with photo and QR) for students and staff in bulk. *Acceptance:* A4 sheet layout, 8 or 10 cards per page.

### 8.19 Reports and exports (`RPT`)

- **FR-RPT-01 — Standard reports (R1/R2).** Every module lists its reports in a Reports section with filters, Excel/PDF export and scheduled e-mail. *Acceptance:* reports respect scope; exports over 10,000 rows run as background jobs.
- **FR-RPT-03 — Reporting layer (R1).** A read-only, scoped query layer of named report functions (inputs, outputs, permission) used by dashboards, exports and, later, AI. Daily metrics are pre-computed into `daily_metrics`. *Acceptance:* dashboards read only from this layer; each function has tests for scope.
- **FR-RPT-02 — Government data (R3).** Export student data in a format usable for UDISE+ entry [ASSUMPTION: format to be researched]. *Acceptance:* covers mandatory fields.

### 8.20 AI features (`AI`) — R4, after core product

The product owner plans many AI features later (natural-language chat, analytics). R1 to R3 build no AI features, but they must keep data clean and expose a scoped, read-only reporting layer (FR-RPT-03) that AI will use later.


- **FR-AI-01 — Ask a question / chat over school data (R4).** Owners, principals and accountants ask in English or Hindi ("How much fee is pending for class 8?") and get an answer with a table or chart and the filters used. Implemented by the model choosing from a fixed set of safe, scoped report tools, never by generating raw SQL. *Acceptance:* answers only from data within the user's scope; shows "I don't know" when no tool fits.
- **FR-AI-02 — Report-card remarks (R4).** See FR-EXM-08.
- **FR-AI-03 — Fee-default risk (R4).** Flag students likely to miss the next installment from payment history; suggests a reminder or call. *Acceptance:* shows the reasons; no automated penalty.
- **FR-AI-04 — Parent WhatsApp assistant (R4).** Parents ask "What is today's homework?", "How much fee is due?" on WhatsApp and get answers for their own children, plus a pay link. *Acceptance:* identity verified by the registered mobile; escalates to the school when unsure.
- **FR-AI-05 — Question paper helper (R4).** Generate draft question papers from chapters and blueprint. *Acceptance:* teacher edits before use.
- **AI rules:** student data is sent to the AI provider only under a data-processing agreement, with no training on our data; names can be replaced with placeholders where possible; every AI output that reaches a parent is approved by a staff member, except the parent assistant's factual lookups.

### 8.21 Audit, privacy and platform administration (`AUD`, `PLT`)

- **FR-AUD-01 — Audit log (R1).** Record who, when, from which IP/device, entity, action, and before/after values for: marks, attendance edits, fees (invoices, payments, concessions, waivers, refunds), role and permission changes, exports, logins, impersonation. *Acceptance:* append-only; viewable by `audit.view`; retained 7 years for financial records [ASSUMPTION].
- **FR-AUD-02 — Data export and deletion (R2).** An organization can export all its data (Excel/CSV + files zip). On contract end, data deleted after 90 days with notice; a guardian can request access and correction of their own data. *Acceptance:* export job completes for a 2,000-student school in under 30 minutes.
- **FR-AUD-03 — Breach response (R1).** Runbook and tooling to identify affected organizations and users and notify them and the Data Protection Board within the legal deadline (72 hours for the detailed report). *Acceptance:* runbook in `docs/runbooks/breach.md`; quarterly drill.
- **FR-PLT-01 — Platform admin console (R1).** Search organizations, view health (last login, usage, credits, payments), change plan, extend trial, toggle modules, impersonate a user with reason (time-limited, audited, visible banner). *Acceptance:* only `platform_admin`, with 2FA.
- **FR-PLT-02 — Usage analytics (R1).** Product analytics events (section 16) for every key action. *Acceptance:* no personal data in event properties beyond internal IDs.

### 8.22 School website and admissions marketing (`WEB`) [ASSUMPTION: scope to confirm]

- **FR-WEB-01 — School website (R2).** Each branch gets a public, mobile-first website at `schoolname.smartschool.in` or the school's own domain: home, about, principal's message, academics, facilities, gallery, notices and events (published from the app), results highlights, fee and admission information, contact and map. Built from templates with the school's colours and logo; edited in a simple page editor, no coding. *Acceptance:* Lighthouse performance, SEO and accessibility scores of 90+ on mobile; content changes go live in under a minute.
- **FR-WEB-02 — Admissions enquiry and lead capture (R2).** Enquiry and "book a campus visit" forms on the website feed FR-ADM-01, with source tracking (website, Google, Facebook, walk-in, referral). *Acceptance:* each enquiry gets an instant WhatsApp acknowledgement.
- **FR-WEB-03 — Admissions campaigns (R3).** Admission-season landing pages, WhatsApp campaigns to past enquiries (marketing templates, opt-in only), referral codes for current parents, and a funnel report from visit to admission. *Acceptance:* campaign messages only to contacts with recorded opt-in; costs shown before sending.
- **FR-WEB-04 — SEO and listings (R3).** Structured data for schools, sitemap, Google Business Profile link, fast loading. *Acceptance:* passes Google's rich-results test for the school type.

### 8.23 Languages (`I18N`) — global from day one

- **FR-I18N-01 — Every surface translatable (R1).** All UI text, validation messages, emails, WhatsApp/SMS templates, PDFs (receipts, report cards, certificates), website templates and error messages come from translation files. English and Hindi ship in R1. *Acceptance:* a CI check fails if any user-facing string is hard-coded or a key is missing in any shipped language.
- **FR-I18N-02 — Language per user and per document (R1).** Each user picks a language; messages go in the recipient's language; the school chooses the language(s) for printed documents (for example bilingual report cards). *Acceptance:* switching language needs no reload of data.
- **FR-I18N-03 — Locale formats (R1).** Numbers, currency (lakh/crore grouping), dates and times follow the locale; Devanagari fonts render correctly on screen and in PDFs. *Acceptance:* PDF snapshot tests in both languages.
- **FR-I18N-04 — School content in two languages (R2).** Names of classes, subjects, fee heads and notices can have a Hindi version alongside English. *Acceptance:* falls back to English when a translation is missing.
- **FR-I18N-05 — Adding a language (R3).** A new language is added by adding translation files and templates only, no code changes. *Acceptance:* documented in `docs/i18n.md`.

---

## 9. Key user flows

1. **Teacher marks attendance (R1):** open app → home shows "Mark 7-B" → tap → list with all present → tap 3 absentees → Save → toast "Saved, 3 parents notified". Target: under 30 seconds.
2. **Parent pays fee from WhatsApp (R1):** reminder arrives "₹12,500 due on 10 Jul for Aarav, Class 5-A. Pay: link" → link opens a mobile page (OTP if not logged in) → shows installment and fine → pays by UPI → receipt PDF on WhatsApp within 2 minutes.
3. **Accountant collects at counter (R1):** search by name or mobile → dues shown oldest first → select → cash → Collect → receipt prints and goes to WhatsApp. Target: under 20 seconds.
4. **Principal approves a concession (R1):** WhatsApp/in-app alert "1 concession awaiting approval" → open action inbox → see student, request, reason, amount → tap Approve → accountant and requester notified.
5. **Owner morning check (R1):** open app → all-branch tiles: collection yesterday, today's attendance, staff absent, pending approvals → tap a red branch → branch detail.
6. **School self-onboards (R2):** sign up → wizard → import Excel → set fee structure → invite staff → send parent activation messages → first attendance the next morning.
7. **Publish results (R2):** teachers submit marks → class teacher reviews → principal gets "Class 8 results ready" in inbox → preview → Publish → parents get report card on WhatsApp.

---

## 10. Non-functional requirements

### 10.1 Performance and scale

- p95 API latency under 300 ms for reads and 600 ms for writes at 100 requests per second per region.
- Home dashboards under 2 s on a mid-range Android phone over 4G; first load of the web app under 200 KB of JavaScript on parent pages.
- Design target for the first 2 years: 2,000 branches, 20 lakh students, 40 lakh guardian accounts, 5 crore attendance marks a year, peak 5,000 concurrent users at 9–10 AM.
- Background jobs: 50,000 messages in 15 minutes during fee-reminder runs.

### 10.2 Availability and data safety

- 99.9% monthly uptime for the API and web app between 06:00 and 22:00 IST; planned maintenance only 23:00–05:00.
- Database backups: continuous point-in-time recovery for 14 days plus daily snapshots kept 35 days; restore drill each quarter. RPO 15 minutes, RTO 4 hours.
- All data hosted in India. Stage 1 (until the first paying school): low-cost managed hosting in a Mumbai region. Stage 2 (paying schools): AWS Mumbai `ap-south-1` with disaster-recovery snapshots copied to Hyderabad `ap-south-2`. See section 11.4.

### 10.3 Security (non-negotiable)

1. **Tenant isolation in two layers:** every tenant-owned table has `organization_id` (and `branch_id` where relevant); application code scopes every query through a single data-access layer; PostgreSQL row-level security policies enforce the same rule using a per-request session variable. A query without tenant context must fail.
2. **Permission check on every endpoint** through a declarative decorator (for example `@RequirePermission('fees.collect')`), plus scope filtering (O/B/A/S). Endpoints without a permission declaration fail CI (lint rule or test).
3. **OWASP ASVS level 2** practices: input validation with shared schemas, output encoding, CSRF protection for cookie auth, strict CORS, security headers, rate limiting, dependency scanning, secret scanning.
4. **Encryption:** TLS 1.2+ everywhere; encryption at rest for database and files; field-level encryption for bank details, guardian ID numbers and medical notes.
5. **Secrets** only in a secrets manager; never in code, logs or the client.
6. **Logging:** structured logs with automatic redaction of tokens, OTPs, phone numbers (keep last 4) and names in error payloads.
7. **Files:** private bucket, signed URLs, virus scan on upload, type and size limits.
8. **Payments:** verify gateway signatures; amounts always computed on the server.
9. **Least privilege for staff of smartSchool:** production data access only through the audited admin console.
10. **Annual third-party penetration test** before commercial launch (R2) and yearly after.

### 10.4 Privacy and compliance (DPDP Act 2023 and Rules 2025)

- smartSchool is a **data processor** for the school (data fiduciary). Contract (DPA) template in `docs/legal/` [ASSUMPTION: drafted by a lawyer before R2].
- Collect only data needed for school operations; optional fields are clearly optional.
- Privacy notice for guardians shown at first login in English and Hindi, with grievance contact.
- Children's data used only for academic, safety and health purposes (school exemption in section 2.3). No advertising, no selling, no profiling for marketing.
- Any separate use (for example offering fee financing) requires explicit opt-in consent recorded with timestamp and text version.
- Breach notification per FR-AUD-03.
- Data retention schedule per entity, documented in `docs/data-retention.md`.

### 10.5 Usability, accessibility and language

- **One responsive web app for all roles and all devices** (phone, tablet, desktop); no native apps in R1–R3. Every screen must work from 360 px wide upward. Parent, teacher, owner and principal screens are designed mobile-first; accountant and admin data-entry screens are designed desktop-first but must remain usable on a phone. Installable as a PWA with web push notifications.
- WCAG 2.1 AA for colour contrast, focus states and labels.
- English and Hindi at R1 across every surface (section 8.23); more languages added through translation files only (Marathi, Tamil, Telugu, Bengali, Kannada, Gujarati planned) [ASSUMPTION: order by sales region].
- Works on Android 9+ phones with 2 GB RAM; Chrome, Edge, Safari, Firefox latest two versions.
- Indian formats: ₹ with lakh/crore grouping, DD-MM-YYYY dates, 12-hour times.

### 10.6 Observability

- Error tracking (Sentry), metrics and traces (OpenTelemetry), uptime checks, alerting to the on-call channel. Every request has a correlation ID shown in error messages for support.

---

## 11. Architecture and tech stack

### 11.1 Principles

- **One language (TypeScript) end to end** so agents share types and validation across web, API and jobs.
- **Modular monolith:** one API service with strict module boundaries plus one worker process. Split into services only when a module has a proven scaling need.
- **Provider adapters for everything external** (payments, WhatsApp, SMS, email, storage, AI, maps). Providers are chosen later and swapped by configuration, never by rewriting business code.
- **Cheap until revenue:** the stage 1 setup runs on a few small managed servers; the same code moves to AWS at stage 2 without changes.
- **Boring, well-documented tools** that coding agents know well.

### 11.2 Stack

| Layer | Choice | Notes |
| --- | --- | --- |
| Monorepo | pnpm workspaces + Turborepo | `apps/web`, `apps/api`, `apps/worker`, `packages/*` |
| Language | TypeScript (strict mode) everywhere | No `any` without a comment explaining why |
| Web app | Next.js (App Router), React, Tailwind CSS, shadcn/ui (Radix), TanStack Query, React Hook Form | One responsive app for all roles; PWA via a service worker (installable, web push, offline attendance) |
| Charts | Recharts (or ECharts for heavy dashboards) | |
| i18n | next-intl with JSON message files (`en`, `hi`) | No hard-coded UI strings |
| API | NestJS (Express adapter), REST + OpenAPI generated from decorators | Guards for auth, permissions, tenant context, entitlements |
| Validation | Zod schemas in `packages/contracts`, shared by web and API | API request/response types generated from them |
| Database | PostgreSQL 16+ | Row-level security for tenant isolation |
| ORM and migrations | Prisma (schema + migrations); raw SQL migrations for RLS policies and views | Tenant context set per transaction with `set_config('app.org_id', ...)` |
| Jobs and scheduling | pg-boss (Postgres-backed queue) in stage 1, behind a `JobQueue` interface; BullMQ + Redis in stage 2 if needed | Keeps stage 1 to a single database |
| Cache | In-process LRU in stage 1; Redis in stage 2 | Permissions cache keyed by membership and version |
| Files | S3-compatible object storage (AWS S3 Mumbai) behind a `FileStore` interface | Private bucket, signed URLs |
| PDFs | HTML templates (React components rendered to HTML) → headless Chromium (Playwright) in the worker | Receipts, report cards, certificates, ID cards |
| Excel | ExcelJS for import/export | Streaming for large files |
| Auth | Own implementation: Argon2id, JWT access token (15 min) + rotating refresh token in httpOnly cookie | OTP via messaging adapter |
| Payments | `PaymentGateway` interface; first adapter chosen later (Razorpay, Cashfree, PayU or similar) [ASSUMPTION: build a mock adapter first] | Webhooks, refunds, settlements, split payments |
| Messaging | `WhatsAppProvider`, `SmsProvider`, `EmailProvider` interfaces; first adapters chosen later; console/mock adapters for development | Template registry, delivery callbacks, cost logging |
| AI | `AiProvider` interface; default Claude API | Tool-calling over safe report functions only (FR-AI-01) |
| Maps (R3) | `MapProvider` interface | Bus tracking |
| Observability | Sentry (errors, web + API), OpenTelemetry, pino logs with redaction | |
| Product analytics | PostHog (self-hosted later) or similar, behind `Analytics` interface | IDs only, no personal data |
| Testing | Vitest (unit), Supertest (API), Playwright (end-to-end), Testcontainers (Postgres in tests) | |
| CI/CD | GitHub Actions | Section 17.5 |
| Local dev | Docker Compose: Postgres, MinIO (S3), Mailpit, mock gateway | `pnpm dev` starts everything |

### 11.3 Repository layout

```
smartschool/
  apps/
    web/                 Next.js app (all roles, responsive, PWA) + public school websites served by host name
    api/                 NestJS API
      src/modules/       one folder per module: tenancy, auth, iam, academics, students,
                         admissions, staff, attendance, fees, communication, dashboards,
                         exams, timetable, homework, transport, billing, payroll, library,
                         certificates, reports, website, settings, ai, audit, platform
      src/common/        guards, interceptors, tenant context, errors, pagination
    worker/              job handlers: messages, reminders, fines, PDFs, imports, exports, reconciliation
  packages/
    contracts/           Zod schemas + generated types shared by web and api
    db/                  Prisma schema, migrations, RLS SQL, seed scripts
    providers/           adapters: payments, whatsapp, sms, email, storage, ai, maps (+ mocks)
    ui/                  shared React components and design tokens
    pdf-templates/       receipt, report card, certificate, ID card templates
    config/              eslint, tsconfig, tailwind presets
  docs/
    prd.md               this document
    specs/               one spec per feature slice (template in 17.3)
    decisions/           architecture decision records
    runbooks/            deploy, restore, breach, incident
  CLAUDE.md
  docker-compose.yml
```

### 11.4 Hosting stages and cost

| Stage | When | Setup | Estimated monthly cost |
| --- | --- | --- | --- |
| 0 — Local | Building M0–M3 | Docker Compose on the developer machine; preview deploys optional | ₹0 to ₹1,000 |
| 1 — Low-cost | Demo and pilots, until the first paying school | One small managed app host for web + API + worker and one managed PostgreSQL with daily backups, in an Indian region (for example DigitalOcean Bangalore or AWS Lightsail Mumbai) [ASSUMPTION]; S3 Mumbai for files; free tiers of Sentry and PostHog | ₹3,000 to ₹8,000 |
| 2 — Production | First paying schools onward | AWS Mumbai: ECS Fargate (web, API, worker), RDS PostgreSQL Multi-AZ with point-in-time recovery, ElastiCache Redis, S3, CloudFront, Secrets Manager, WAF | ₹25,000 to ₹60,000, growing with usage |

Code must not depend on the stage: all infrastructure is reached through environment variables and adapters. Infrastructure-as-code (Terraform or AWS CDK) is written at stage 2.

### 11.5 Request lifecycle

1. Request arrives with access token and `X-Membership-Id` header.
2. `AuthGuard` verifies the token.
3. `TenantContextInterceptor` loads the membership (organization, branch, role, scope) from cache and opens a transaction with `app.org_id`, `app.branch_id` and `app.user_id` set for RLS.
4. `PermissionGuard` checks the route's declared permission and scope.
5. `EntitlementGuard` checks the module is enabled for the branch's plan.
6. Handler calls the module service; the service uses the scoped repository.
7. `AuditInterceptor` writes audit entries for routes marked `@Audited`.
8. Errors return the standard error shape (section 13).

### 11.6 System design principles

- **Clean module boundaries (domain-driven):** each module owns its tables and exposes a service interface; other modules never read its tables directly. Cross-module reactions use domain events.
- **Layered code inside each module:** `domain` (entities, value objects, rules; no framework code), `application` (use cases, transactions, permission checks), `infrastructure` (repositories, providers), `interface` (controllers, DTOs). Business rules such as fee calculation live in pure, unit-tested domain code.
- **Domain events with a transactional outbox:** events such as `AttendanceMarked`, `PaymentReceived`, `ResultsPublished` are written to an `outbox` table in the same transaction and delivered by the worker, so notifications, metrics and audit never get lost or sent twice.
- **Read models for dashboards (CQRS-lite):** dashboards read pre-computed metrics and summary tables updated by events and nightly jobs, so they stay fast at scale.
- **Idempotency everywhere money or messages move**, using idempotency keys and unique constraints.
- **Configuration over code:** school rules come from the settings framework (FR-TEN-06), not from `if` statements per school.
- **Stateless API** that scales horizontally; all state in Postgres, object storage and (stage 2) Redis.
- **Feature flags** for gradual rollout and for per-school pilots of new features.
- **Fail safe:** provider outages degrade gracefully (queue and retry with backoff, SMS fallback for WhatsApp, clear UI messages).

---

## 12. Data model

All tables have `id` (UUID v7), `created_at`, `updated_at`; tenant-owned tables have `organization_id` and, where relevant, `branch_id`; soft delete via `archived_at` where history matters. Money columns are `bigint` paise. Enumerations are Postgres enums or check constraints.

| Area | Tables (key columns) |
| --- | --- |
| Tenancy | `organizations` (name, legal_name, gstin, state, plan_status, is_demo) · `branches` (organization_id, code, name, institution_type, board, address, settings jsonb, logo_file_id, timezone) · `academic_years` (branch_id, name, starts_on, ends_on, is_current, status) · `holidays` (branch_id, date, name, type) · `branch_modules` (branch_id, module_key, enabled, source: plan or addon) |
| Identity | `users` (mobile, email, name, password_hash, preferred_language, status) · `refresh_tokens` (user_id, family_id, hash, expires_at, revoked_at) · `otp_challenges` (target, hash, purpose, attempts, expires_at) · `invitations` |
| Access | `roles` (organization_id null for system, key, name, is_system) · `permissions` (key, module, description) · `role_permissions` (role_id, permission_key, scope: O/B/A/S) · `memberships` (user_id, organization_id, branch_id null for org-wide, role_id, status) · `teacher_assignments` (membership_id, section_id, subject_id, is_class_teacher) |
| Academics | `classes` (branch_id, academic_year_id, name, order, stream) · `sections` (class_id, name, capacity, room) · `subjects` (branch_id, code, name, type) · `class_subjects` (class_id, subject_id, is_optional) |
| Students | `students` (branch_id, admission_no, first_name, last_name, dob, gender, photo_file_id, apaar_id, pen, category, address jsonb, medical_notes encrypted, status) · `guardians` (user_id, name, relation, mobile, email, occupation) · `student_guardians` (student_id, guardian_id, is_primary, can_pickup, receives_messages) · `enrolments` (student_id, academic_year_id, section_id, roll_no, status) · `student_documents` (student_id, type, file_id) |
| Admissions | `enquiries` (branch_id, child_name, class_sought, guardian_name, mobile, source, stage, owner_membership_id, next_follow_up_at) · `enquiry_events` |
| Staff | `staff` (branch_id, user_id, employee_code, designation, department, type, joined_on, bank_details encrypted) · `staff_attendance` · `leave_types` · `leave_balances` · `leave_requests` (requester, type, from, to, status, approver) · `substitutions` |
| Attendance | `attendance_sessions` (section_id, date, marked_by, marked_at, locked) · `attendance_marks` (session_id, student_id, status, note) · `student_leave_requests` |
| Fees | `fee_heads` · `fee_structures` (branch_id, academic_year_id, class_id, category, name) · `fee_structure_items` (structure_id, head_id, amount) · `installment_plans` · `installments` (plan_id, name, due_on, share) · `student_fee_plans` (student_id, structure_id) · `invoices` (student_id, installment_id, number, due_on, subtotal, concession, fine, total, paid, balance, status) · `invoice_lines` · `concessions` (student_id, type, value, heads, status, requested_by, approved_by) · `fine_rules` · `payments` (branch_id, student_id, amount, mode, status, gateway, gateway_ref, idempotency_key, received_by) · `payment_allocations` (payment_id, invoice_id, amount) · `receipts` (payment_id, number, file_id, verify_token) · `cheques` · `refunds` · `day_closes` |
| Communication | `notices` (branch_id, title, body, attachments, created_by, scheduled_at, status) · `notice_targets` (notice_id, target_type, target_id) · `message_templates` (key, channel, language, provider_template_id, category) · `messages` (recipient_user_id, channel, template_key, payload jsonb, status, provider_ref, cost_credits, sent_at, delivered_at, read_at) · `credit_ledger` (branch_id, delta, reason, ref) · `calendar_events` · `conversations`, `conversation_messages` (R2) · `tickets` (R2) |
| Dashboards | `action_items` (assignee_membership_id or role+scope, type, entity_type, entity_id, status, due_at) · `daily_metrics` (branch_id, date, metric_key, value) materialized by jobs |
| Exams | `assessment_schemes` · `terms` · `exams` (scheme_id, term_id, name, weightage) · `exam_subjects` (exam_id, class_subject_id, max_marks, date) · `marks` (exam_subject_id, student_id, value, code, entered_by, locked) · `grade_scales` · `co_scholastic_grades` · `remarks` · `report_cards` (student_id, term_id, file_id, published_at) |
| Timetable and homework | `bell_schedules`, `periods`, `timetable_slots` (section_id, day, period_id, subject_id, teacher_membership_id, room) · `homework` · `homework_submissions` |
| Transport | `vehicles`, `drivers`, `routes`, `stops`, `student_transport`, `trips`, `trip_locations`, `boarding_events` |
| Billing (ours) | `plans` (key, name, price_per_student, min_students, entitlements jsonb, included_credits, active) · `addons` · `subscriptions` (organization_id, plan_id, status, period_start, period_end, billed_students) · `subscription_items` (branch_id, plan or addon, quantity, unit_price) · `platform_invoices` (number, gst breakdown, status) · `platform_payments` · `coupons` · `partners` |
| Payroll, library, certificates | `salary_components`, `salary_structures`, `payroll_runs`, `payslips` · `books`, `book_copies`, `book_issues` · `certificate_templates`, `certificates` |
| Settings and website | `settings` (scope: platform/organization/branch, key, value jsonb, version) · `field_configs` (branch_id, form, field, mode: required/optional/hidden) · `website_sites` (branch_id, domain, theme) · `website_pages` (site_id, slug, blocks jsonb, published_at) · `website_media` |
| Events | `outbox` (event_type, payload, status, attempts, available_at) |
| Platform | `audit_logs` (organization_id, actor_user_id, membership_id, action, entity_type, entity_id, before jsonb, after jsonb, ip, user_agent, at) — append-only · `files` (organization_id, bucket_key, mime, size, checksum, uploaded_by) · `imports`, `exports` (status, counts, error_file_id) · `consents` (user_id, purpose, text_version, given_at, withdrawn_at) · `feature_flags` |

**Uniqueness rules (enforced in DB):** `branches(organization_id, code)`, `students(branch_id, admission_no)`, `enrolments(student_id, academic_year_id)`, `attendance_sessions(section_id, date)`, `attendance_marks(session_id, student_id)`, `invoices(branch_id, number)`, `receipts(branch_id, number)`, `payments(idempotency_key)`.

**Sequence numbers** (admission, invoice, receipt, certificate) come from a `sequences` table updated with row locks inside the same transaction.

---

## 13. API conventions

- REST under `/api/v1`, JSON, camelCase fields, ISO-8601 timestamps in UTC, dates as `YYYY-MM-DD` in branch timezone.
- Resource paths are scoped by the active membership, not by IDs in the path (for example `GET /api/v1/students`, not `/orgs/:id/branches/:id/students`). The platform console uses `/api/v1/platform/...`.
- Pagination: cursor-based, `?limit=50&cursor=...`; responses `{ data: [...], nextCursor }`.
- Filtering and sorting: `?filter[classId]=...&sort=-createdAt`.
- Errors: `{ error: { code: "FEE_ALREADY_PAID", message: "...", details: {...}, correlationId } }` with correct HTTP status; error codes listed in `packages/contracts/errors.ts`.
- Idempotency: all POSTs that create money movements or send messages require an `Idempotency-Key` header.
- Webhooks from providers: `/api/v1/webhooks/{provider}`; verify signature; store raw payload; process in a job; respond 200 quickly.
- OpenAPI document generated on build and published at `/api/docs` in non-production.
- Versioning: breaking changes only in `/api/v2`; additive changes allowed in v1.

---

## 14. Frontend and UX guidelines

The product must feel modern, fast and calm, at the level of the best consumer apps, not a typical ERP. UX quality is a release gate, not polish for later.

- **Design quality bar:** a clean visual language with generous spacing, clear typography, one accent colour per school brand, subtle motion (150 to 250 ms transitions, respecting reduced-motion settings), light and dark themes, and consistent icons.
- **Design system first:** every component lives in `packages/ui`, is documented in Storybook with all states, and is covered by visual regression tests. Screens are assembled from these components only.
- **Speed is UX:** Core Web Vitals targets on a mid-range phone over 4G: LCP under 2.5 s, INP under 200 ms, CLS under 0.1. Lighthouse 90+ for performance and accessibility on key screens, checked in CI.
- **Command palette** (Ctrl/Cmd+K) on desktop to jump to any student, staff member, screen or action.
- **Progressive disclosure:** show the few choices that matter, with advanced options folded away; sensible defaults everywhere.
- **Usability testing:** each R1 flow in section 9 is tested with at least 3 real users of that role before pilot; findings fixed before release.

- **Navigation:** on phones, a bottom tab bar per role (Home, Inbox, main module, More); on tablet and desktop, a left sidebar. Menus are generated from permissions and enabled modules.
- **Home and Inbox are always the first two destinations** for every role (one-tap control).
- **Design system** in `packages/ui`: tokens for colour, spacing, typography; components for tiles, data tables (sortable, filterable, responsive card view on phones), forms, steppers, empty states, skeleton loaders and toasts.
- **States:** every screen has loading, empty, error and no-permission states.
- **Forms:** inline validation from shared Zod schemas; never lose user input on error.
- **Tables on phones** collapse to cards; bulk actions remain available.
- **Speed:** optimistic updates for attendance and inbox actions; prefetch the next likely screen.
- **Print:** receipts and registers have print-optimized layouts.
- **Branding:** school logo and name in header and documents; smartSchool brand small in footer (removed with branded add-on).
- **Language switcher** in profile; Hindi text must not break layouts (test with long strings).

---

## 15. Integrations

| Integration | Purpose | Release | Provider |
| --- | --- | --- | --- |
| Payment gateway | Online fee payment, refunds, settlements, split to branch accounts | R1 | To decide; mock first [ASSUMPTION] |
| WhatsApp Business Platform | Alerts, reminders, receipts, report cards, parent assistant | R1 | Meta Cloud API directly or a BSP; to decide |
| SMS (DLT) | Fallback and OTP | R1 | To decide |
| Email | Invoices, reports, staff | R1 | To decide (for example Amazon SES) |
| Object storage | Files | R1 | S3-compatible |
| AI | Remarks, ask-a-question, parent assistant | R2/R3 | Claude API |
| Biometric devices | Staff attendance import | R2 | CSV import first |
| Maps | Bus tracking | R3 | To decide |
| Tally | Accounting export | R3 | XML export |
| DigiLocker / APAAR | Fetch or verify APAAR IDs | R4 | Research needed |
| Fee financing partner | EMI for parents | R4 | Partner to be chosen |

---

## 16. Metrics and analytics

**North-star metric:** weekly active schools — branches where attendance was marked on at least 4 days and at least one fee was collected in the week.

| Area | Metric | Target at 12 months [ASSUMPTION] |
| --- | --- | --- |
| Adoption | Sections with attendance marked daily | 90% |
| Adoption | Guardians activated (logged in at least once) | 70% |
| Money | Share of fee value paid online | 60% |
| Money | Days from due date to payment (median) | Down 30% vs school's baseline |
| Teachers | Time to mark attendance (median) | Under 30 s |
| Business | Trial to paid conversion | 25% |
| Business | Logo churn per year | Under 10% |
| Business | Net revenue retention | Over 110% |
| Support | Tickets per 100 active users per month | Under 2 |

Analytics events (IDs only): `attendance_marked`, `fee_collected`, `online_payment_succeeded`, `reminder_sent`, `inbox_action_completed`, `notice_sent`, `results_published`, `ai_question_asked`, `upgrade_prompt_viewed`, `trial_started`, `subscription_paid`.

---

## 17. How AI agents build and maintain this product

### 17.1 Workflow

1. **Spec:** for each milestone slice, an agent writes `docs/specs/NNN-slug.md` from the PRD requirement IDs using the template below. The product owner approves it.
2. **Build:** a builder agent implements the spec on a branch: migration → contracts → API → worker jobs → UI → tests → docs.
3. **Self-check:** the agent runs `pnpm lint && pnpm typecheck && pnpm test && pnpm e2e` locally; all must pass.
4. **PR:** small PR (target under 500 changed lines excluding generated files) titled `[FR-ATT-01] Daily attendance marking`; description lists requirement IDs, acceptance criteria and how each is tested, screenshots of new screens on phone and desktop widths, and any decisions made.
5. **Review:** a review agent checks the PR against section 10.3 security rules and the spec, then the product owner reviews and merges.
6. **Deploy:** merge to `main` deploys to staging automatically; production deploys are manual, weekly, approved by the product owner.
7. **Maintain:** a scheduled agent weekly updates dependencies, fixes failing tests, triages new Sentry errors into issues and proposes fixes as PRs.

**Spec template (`docs/specs/_template.md`):** Goal · Requirement IDs · User stories · Screens (phone and desktop) · API endpoints with request/response schemas · Database changes · Jobs and notifications · Permissions and scopes · Edge cases · Acceptance tests · Out of scope.

### 17.2 `CLAUDE.md` (create at the repo root in milestone M0)

```markdown
# smartSchool — agent guide

Read docs/prd.md sections 0, 10.3, 11, 12, 13 and 17 before changing code.

## Commands
- pnpm i                 install
- pnpm dev               start web, api, worker with docker compose services
- pnpm db:migrate        apply migrations; pnpm db:seed seeds demo school
- pnpm lint | typecheck | test | e2e
- pnpm gen               regenerate Prisma client and API types

## Hard rules
- Every API route declares @RequirePermission(...) and goes through tenant context. No exceptions.
- Never query tenant tables outside the scoped repository. RLS is on; do not disable it.
- Money is integer paise (bigint). Never use floats for money.
- Payments are marked paid only from verified webhooks or counter collection.
- Every create of payments or messages uses an idempotency key.
- No secrets, tokens, OTPs, full phone numbers or names in logs.
- All UI text through i18n (en, hi). No hard-coded strings.
- All screens must work at 360 px width and on desktop.
- External services only through packages/providers adapters.
- New tables: organization_id (+ branch_id), RLS policy, indexes, audit where money/marks/attendance.
- Tests: each requirement ID has tests; each route has missing-permission and other-tenant tests.

## Conventions
- Module folder: controller, service, repository, dto (from contracts), jobs, tests.
- Requirement IDs in PR titles and test names: it('FR-FEE-06 collects partial payment', ...)
- Decisions go in docs/decisions/NNNN-title.md.

## Ask the product owner before
Adding paid services, changing pricing/entitlements, deleting data, changing shipped columns, production deploys.
```

### 17.3 Definition of done (every PR)

- All acceptance criteria of the referenced requirement IDs pass as automated tests.
- Lint, type check, unit, API and end-to-end tests pass in CI; coverage of new service code at least 80%.
- Permission and tenant-isolation tests added for new routes.
- Migrations are reversible or documented as forward-only; RLS policy added for new tenant tables.
- i18n keys added for English and Hindi.
- Screens checked at 360 px, 768 px and 1280 px widths (Playwright screenshots attached).
- Audit entries for sensitive actions.
- OpenAPI updated; `CLAUDE.md` and docs updated if conventions changed.

### 17.4 Testing strategy

- **Unit:** pure logic such as fee calculation, fines, concessions, grade computation, timetable clashes, attendance percentage. Property-based tests for money allocation (sum of allocations always equals payment).
- **API:** every endpoint, including 401, 403 (missing permission), 404 for another tenant's IDs (never 403, to avoid leaking existence) and validation errors.
- **Database:** RLS tests that connect as the app role with a different `app.org_id` and confirm zero rows.
- **End-to-end (Playwright):** the 7 flows in section 9 on phone and desktop viewports.
- **Load (k6), before R2:** 9 AM attendance peak and fee-reminder run.
- **Contract tests** for provider adapters using recorded fixtures.

### 17.5 CI/CD

- On every PR: install with cache, lint, typecheck, unit + API tests with a Postgres service, build, end-to-end against a preview environment (or docker compose), secret scan, dependency audit.
- On merge to `main`: deploy to staging, run smoke tests.
- Production: manual approval; run migrations first (expand-then-contract for breaking changes); automatic rollback on failed health checks.

### 17.6 Seed and demo data

`pnpm db:seed` creates: one organization with two CBSE branches, academic year 2026-27, classes Nursery to 12 with two sections each, 30 staff, 1,200 students with guardians (including siblings across branches), fee structures with quarterly installments, 60 days of attendance, payments with some defaulters, one completed exam term. Use fake but realistic Indian names and phone numbers in a reserved test range.

### 17.7 Code quality standards

- **TypeScript strict** everywhere; no `any`, no non-null assertions without a comment; exhaustive `switch` on unions.
- **Linting and formatting:** ESLint (typescript-eslint strict, import order, no cycles between modules, React hooks rules, jsx-a11y), Prettier, enforced in CI and pre-commit hooks.
- **Principles:** single responsibility, small functions, clear names, no duplicated business rules, dependency injection for providers, composition over inheritance, no premature abstraction.
- **Module boundary checks:** a lint rule (for example dependency-cruiser) fails CI when a module imports another module's internals.
- **Commits and PRs:** Conventional Commits; PR template with requirement IDs, screenshots, test evidence and risk notes.
- **Coverage:** at least 80% lines on domain and application layers; 100% on money and permission logic.
- **Static analysis and security:** CodeQL or Semgrep, dependency audit, secret scanning on every PR.
- **Documentation:** every module has a `README.md` (purpose, main use cases, events in and out); public functions have short doc comments where intent is not obvious.
- **Performance budgets** in CI: web bundle size per route, API p95 in load tests before each release.
- **Code review checklist** for the review agent and the owner: requirement met, tests meaningful, permission and tenant checks present, no secrets or personal data in logs, i18n complete, responsive at 3 widths, accessible, no new warnings.

---

## 18. Milestones

Each milestone ends with a demo on staging and exit criteria checked by the product owner. Durations assume agents working in parallel with one owner reviewing [ASSUMPTION]; the real pace depends on review time.

| Milestone | Contents (requirement IDs) | Exit criteria |
| --- | --- | --- |
| **M0 — Foundation** (2 weeks) | Monorepo, CI with quality gates (17.7), Docker Compose, `CLAUDE.md`, design system and Storybook, i18n framework (FR-I18N-01 to 03), settings framework (FR-TEN-06), outbox and events, error handling, logging, OpenAPI, provider mock adapters, seed framework | `pnpm dev` runs everything; CI green; empty responsive shell at 360/768/1280 px |
| **M1 — Tenancy, identity and access** (2 weeks) | FR-TEN-01, 02, 04, 05, 07 · FR-AUTH-01 to 05, 07 · roles, permissions, memberships, RLS · FR-AUD-01 · FR-PLT-01 (basic) | Tenant isolation test suite passes; teacher of branch A gets 404 for branch B data; login by password and OTP works |
| **M2 — Setup and people** (2 weeks) | FR-ONB-02, 03, 04 · FR-ACA-01, 02 · FR-STU-01 to 06 · FR-STF-01 · FR-ADM-04 | Demo school imported from Excel in under 5 minutes; search under 300 ms |
| **M3 — Attendance and communication** (2 weeks) | FR-ATT-00 (model), 01, 03 to 07 · FR-COM-01 to 03, 05, 06, 08 | Teacher marks 40 students in under 30 s on a throttled phone profile; absence alerts sent via mock WhatsApp |
| **M4 — Fees** (3 weeks) | FR-FEE-00 to 09, 11, 12 · FR-CRT-01 | Counter collection under 20 s; online payment through mock gateway with webhook; reconciliation job; receipts on WhatsApp |
| **M5 — Dashboards and pilot readiness** (2 weeks) | FR-DSH-01 to 03 · FR-RPT-03 · chairman view · parent experience · usability tests · PWA install and push · first real payment and WhatsApp adapters · stage 1 hosting · security review | **R1 done:** pilot school can run attendance, fees and notices daily |
| **Pilot** (4–6 weeks, overlaps M6–M7) | Real school use, weekly feedback, bug fixing | 4 consecutive weeks of daily use; 30%+ of fees paid online |
| **M6 — Academics** (3 weeks) | FR-EXM-01 to 07 · FR-TTB-01 · FR-HW-01, 02 · FR-STF-02 to 04 · FR-DSH-05 to 07 · FR-AUTH-08 | First CBSE term report cards published |
| **M7 — Commercial launch** (3 weeks) | FR-BIL-01 to 08 · FR-ONB-01 · FR-TEN-03 · FR-AUTH-06 · FR-COM-04, 07 · FR-DSH-04 · FR-CRT-02, 03 · FR-ADM-01 · FR-STU-07 · FR-AUD-02, 03 · FR-ATT-02 · FR-WEB-01, 02 · FR-I18N-04 · stage 2 hosting · penetration test | **R2 done:** a new school signs up, onboards and pays without help |
| **M8 — Revenue expansion** (4–6 weeks) | Optional modules: FR-TRN-01 to 03 · FR-ATT-00 (period-wise UI) · FR-WEB-03, 04 · FR-I18N-05 · FR-PAY-01 to 03 · FR-LIB-01 · FR-ADM-02, 03 · FR-FEE-13, 14 · FR-BIL-09 · FR-TTB-02 · FR-RPT-02 | **R3 done:** optional modules switchable per school; add-ons purchasable |
| **M9 — AI** | FR-AI-01 to 05 · FR-EXM-08 · AI analytics | **R4 AI done:** owners chat with their school data safely |
| **Later** | Colleges, hostel, inventory, fee financing, open API, more languages | Separate PRD |

---

## 19. Risks

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Cross-school data leak | Low | Severe | Two-layer isolation, mandatory tests, review agent focus, penetration test |
| Fee rules vary more than modelled | High | High | Collect fee sheets from 5+ CBSE schools before M4; keep rules configurable |
| Teachers do not adopt | Medium | High | 30-second attendance, works on cheap phones, offline in R2 |
| Pricing wrong for the market | Medium | Medium | Plans are configuration; test in pilot interviews; founding discounts |
| WhatsApp template approval or cost changes | Medium | Medium | Utility templates only for alerts; SMS fallback; credits priced with margin |
| AI-built code quality drifts | Medium | High | Strict CLAUDE.md rules, small PRs, CI gates, human review of every merge |
| DPDP compliance gaps | Medium | Severe | Processor contract, privacy notice, retention, breach runbook before May 2027 obligations |
| No pilot school found | Medium | High | Start outreach in M1; offer free pilot and founding discount |
| Cash-heavy schools ignore online payments | Medium | Medium | Counter collection is first-class; payment revenue is not core to plan viability |

---

## 20. Glossary

- **Organization:** a school group or trust that owns one or more branches; the paying customer.
- **Branch:** one school campus.
- **Membership:** a user's role inside an organization or branch.
- **Scope:** how much data a permission covers (O, B, A, S).
- **Installment:** one due date in a fee plan.
- **APAAR ID:** India's lifelong student ID ("One Nation One Student ID"), needed for CBSE board registration.
- **PEN:** Permanent Education Number from UDISE+.
- **DLT:** India's registration system for SMS templates and senders.
- **PWA:** Progressive Web App, a website that installs to the home screen and can send notifications.

---

## 21. Open questions and assumptions

### Answered by the product owner (2026-12-22)

| Question | Answer | Where applied |
| --- | --- | --- |
| First market | CBSE K-12 schools in India | Sections 1, 8.12, 17.6 |
| Pilot school | None yet | Section 5.5, 18 (outreach in M1) |
| Pricing | Keep flexible; focus on product first | Section 5.2 (all pricing is configuration), FR-BIL-01 |
| Parent app | One responsive web app for all devices | Sections 4, 10.5, 14; no native apps in R1–R3 |
| Payment and messaging providers | Decide later | Adapters with mocks (11.2, 15) |
| Running cost | Keep low until first paying school | Hosting stages (11.4) |
| Main selling point | Chairman's at-a-glance view and student progress dashboards; many schools have only paper records and a separate custom website | Sections 1, 4, FR-DSH-06, 07, 8.22 |
| Fee rules | Flexible, with required and optional choices and the best possible UX | FR-FEE-00, FR-TEN-06, 07 |
| Attendance | Once a day now; period-wise needed later as schools scale | FR-ATT-00 |
| Student login | Our call | FR-AUTH-08 (parents first; students optional per class) |
| Languages | English and Hindi, handled globally | Section 8.23 |
| AI | Many AI features (chat, analytics) later | Section 8.20, R4, M9 |
| Transport, library, hostel, payroll | Later, configurable per school | FR-TEN-05, R3 |
| Engineering | Highest code quality, modern UI/UX, sound design principles and system design | Sections 11.6, 14, 17.7 |

### Still open (current assumption in brackets)

1. Pricing level and plan split (Starter ₹99, Growth ₹179, Premium ₹299 per student per year).
2. Fee rules at target schools: installment patterns, fines, concessions, sibling rules (as modelled in 8.9).
3. Should results be withheld for students with unpaid fees? (off by default, school setting).
4. Which languages after Hindi? (by sales region).
5. What exactly should the "marketing system" include beyond the school website and admissions campaigns? (section 8.22).
6. Should the school website replace schools' existing websites, or link to them? (replace, with custom domain).
7. From which class should student login be offered by default? (classes 9 to 12 when a school enables it).
8. Should parents be allowed to message teachers directly? (yes, within hours, teacher can disable).
9. Company GSTIN and state for our own invoices (needed before M7).
10. Legal review of processor contract and privacy notice (before pilot).
11. Exact CBSE report-card formats per class band and any NEP holistic progress card requirement at target schools.
12. Who handles support calls during the pilot? (the product owner).

---

## 22. Sources

- [Careers360 — UDISE+ 2024-25 school and enrolment data](https://news.careers360.com/udise-plus-2024-2025-report-sharp-drop-sc-st-obc-enrolment-government-schools-5.9-lakh-education-ministry-data)
- [PIB — Ministry of Education, teacher count 2024-25](https://pib.gov.in/PressReleasePage.aspx?PRID=2161543)
- [Biometric Update — DPDP Rules 2025 notified, timelines and penalties](https://www.biometricupdate.com/202511/india-notifies-its-sweeping-digital-personal-data-protection-rules)
- [Storyboard18 — DPDP exemptions for schools](https://www.storyboard18.com/digital/dpdp-rules-carve-out-key-exemptions-for-healthcare-providers-schools-and-childcare-services-processing-childrens-data-84208.htm)
- [Careers360 — APAAR ID required for CBSE LOC from 2026-27](https://news.careers360.com/cbse-board-exams-apaar-id-class-9-11-loc-registration-2026-27-two-level-10-maths-social-science-2028)
- [MyOperator — WhatsApp Business API pricing in India 2026](https://myoperator.com/blog/whatsapp-business-api-pricing-india-2026)
- [ProEMS — School ERP software cost in India 2026](https://www.proems.in/guides/school-erp-software-cost-india/) (vendor-written)
- [Vawsum — Best school management software in India 2026](https://vawsum.com/best-school-management-software-in-india/) (vendor-written)
- [Inc42 — GrayQuest raises ₹80 crore for school fee digitisation](https://inc42.com/buzz/grayquest-bags-inr-80-cr-to-digitise-fee-collection-for-schools/amp)
