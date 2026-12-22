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
| packages/providers | Payment, WhatsApp, SMS, email, storage adapters (mocks in dev) |
| packages/i18n | Translations and Indian formatting |
| packages/ui | Design system |

## Status
M0 (foundation), M1 (tenancy, identity, access), M2 (setup and people), M3 (attendance and communication) and M4 (fees and certificates) are complete. Specs in docs/specs, decisions in docs/decisions.

The demo seed creates 2 branches, Nursery to 12 in two sections, 30 staff, 1,200 students with parents, 60 days of attendance, messaging credits, quarterly fee structures with invoices and payments (with defaulters).
