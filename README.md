# smartSchool

School management platform for Indian K-12 schools: a chairman's view of every branch, role dashboards
with one-tap actions, fees, attendance, WhatsApp-first parents and a built-in school website.
Product requirements: [docs/prd.md](docs/prd.md). Agent/developer guide: [CLAUDE.md](CLAUDE.md).

## Quick start
```bash
nvm use && pnpm i
cp .env.example .env            # dev defaults
pnpm db:migrate && pnpm db:seed # schema, RLS, demo school
pnpm dev                        # web http://localhost:3000 · API http://localhost:4000/api/docs
```
Sign in as `owner.org@demo.smartschool.in` / `Demo@School2026` (other roles: see seed output).

## Layout
| Path | What |
| --- | --- |
| apps/web | Next.js 16 app for every role (responsive, PWA, English + Hindi) |
| apps/api | NestJS 12 REST API (`/api/v1`, OpenAPI at `/api/docs`) |
| apps/worker | Outbox delivery and scheduled jobs (pg-boss) |
| packages/contracts | Permissions, modules, settings registry, shared Zod schemas |
| packages/db | Prisma schema, migrations, row-level security, seeds |
| packages/providers | Payment, WhatsApp, SMS, email, storage, book lookup and AI (Claude) adapters (mocks in dev) |
| packages/i18n | Translations and Indian formatting |
| packages/ui | Design system |

## Status
M0 (foundation), M1 (tenancy, identity, access), M2 (setup and people), M3 (attendance and communication), M4 (fees and certificates) M5 (dashboards, school website, PWA push, real provider adapters, stage-1 hosting) M6 (exams and report cards, timetable, homework, staff attendance/leave/substitutes, analytics, student login) and M7 (self-serve signup, own billing with GST invoices, 2FA, support sessions, data export, chat, complaints, daily digest, year rollover, offline attendance, full school website) are complete — **R2: a new school can sign up, onboard and pay without help**. M8 (transport with live bus tracking, payroll, library, admissions CRM with online applications, period-wise attendance, auto timetable, Tally export, branch payment split, partners, UDISE+ export, admission campaigns, data-driven languages) and M9 (AI: ask your school data in English or Hindi over scoped report tools, report-card remark drafts, fee-default risk, a parent WhatsApp assistant and question-paper drafts) are complete — **R3 and R4**. Specs in docs/specs, decisions in docs/decisions.

## Going live
- Deploy: [docs/runbooks/deploy.md](docs/runbooks/deploy.md) (one VM, Docker Compose, automatic HTTPS); grow with [stage-2-hosting.md](docs/runbooks/stage-2-hosting.md).
- Before the first paid school: [pen-test.md](docs/runbooks/pen-test.md).
- AI (Claude API, off until a key is set): [docs/runbooks/ai.md](docs/runbooks/ai.md).
- WhatsApp/SMS templates: [docs/runbooks/whatsapp-templates.md](docs/runbooks/whatsapp-templates.md).
- Security review: [docs/security-review.md](docs/security-review.md) · retention: [docs/data-retention.md](docs/data-retention.md) · breach: [docs/runbooks/breach.md](docs/runbooks/breach.md).

The demo seed creates 2 branches, Nursery to 12 in two sections, 30 staff, 1,200 students with parents, 60 days of attendance, messaging credits, quarterly fee structures with invoices and payments (with defaulters).
