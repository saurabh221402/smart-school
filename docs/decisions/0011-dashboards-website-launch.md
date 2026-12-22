# 0011 — Dashboards, website, PWA and launch adapters (M5)

**Status:** accepted · 2026-12-23

| Topic | Decision |
| --- | --- |
| Dashboard API | One `GET /dashboard` composes tiles per role (owner/chairman, principal, teacher, accountant, parent) from the reporting layer. The UI never adds numbers itself, so every tile links to the list behind it. |
| Reporting layer | `@smartschool/db/reports`: pure query functions (attendance summary, fee collection/outstanding, admissions, pending actions, enquiries, events, metric trend) that run inside the caller's RLS transaction. The same functions will back exports and the AI assistant's tools in M9 (FR-RPT-03). |
| Trends | A `daily_metrics` read model is refreshed hourly by the worker (`metrics` job) and backfilled by the seed. Trend charts read it instead of scanning raw tables. |
| Org-wide users on branch screens | Branch-level endpoints return `VALIDATION_FAILED {reason: branch_required}`. The shared `QueryState` turns that into a branch picker instead of an error. |
| PWA | Service worker with an offline page; Web Push via VAPID. `in_app` messages fan out to every device subscription of the user; subscriptions the browser reports `gone` are deleted. |
| School website | A per-branch `website_sites` row with plain-text content and the school's own data (events, holidays, contact). Served at `/s/{slug}`, at `{slug}.{ROOT_DOMAIN}`, or at a verified custom domain, through a `proxy.ts` rewrite. Enquiries are rate-limited, use a honeypot, and trigger a WhatsApp acknowledgement plus an inbox item. |
| TLS for school hosts | Caddy issues certificates on demand, gated by `GET /public/tls-check`: only app hosts, published subdomains and verified custom domains qualify. |
| Real providers | Plain `fetch` adapters, no vendor SDKs: Razorpay (Orders + Standard Checkout + signed webhooks + settlement recon), Meta WhatsApp Cloud API (named-parameter templates + signed status webhook), MSG91 DLT SMS, SMTP email (nodemailer), and S3-compatible storage (AWS SDK). All are selected by environment variables. |
| Payment retries | A `payment.failed` event no longer finalises a payment. A later `payment.captured` on the same order (a checkout retry) still records the money. |
| Production guard | The API refuses to boot in production with development secrets, an http origin, or mock providers unless `ALLOW_MOCK_PROVIDERS=true` (demo servers). |
| Hosting stage 1 | One VM running Docker Compose (Postgres 16, api, worker, web, Caddy, nightly `pg_dump`). The images come from one multi-stage Dockerfile. Stage 2 (managed DB, object storage, separate worker scaling) arrives with M7. |
| Onboarding before self-serve | Platform admins create a school (`POST /platform/organizations`): trial organization, first branch with the plan's credits, and a WhatsApp-invited owner. Self-serve signup (FR-ONB-01) arrives in M7. |
