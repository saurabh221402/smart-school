# 005 — Dashboards and pilot readiness (M5)

- **Goal:** R1 done. A pilot school can run attendance, fees and notices daily; the owner sees the
  whole school at a glance; parents pay online and get WhatsApp updates on real providers.
- **Requirement IDs:** FR-DSH-01, 02, 03 · FR-RPT-03 · FR-WEB-01/02 (basic, R1) · FR-ADM-01 (enquiry capture)
  · PWA install and push · first real payment and WhatsApp adapters · stage-1 hosting · security review.
- **User stories:**
  - As an owner I open the app and see collection, dues, attendance, admissions and approvals for
    every branch, and I can tap into any number.
  - As a principal or teacher I see what needs doing today (unmarked sections, approvals, events).
  - As a parent I see each child's attendance and dues and pay in two taps.
  - As a school I have a public website with an admission enquiry form, at no extra effort.
  - As the platform team I can onboard a pilot school in one form and deploy with one command.
- **Screens:** `/home` (role-composed, 360 px first), quick actions (FAB), `/website`,
  `/enquiries`, `/s/{slug}` (public), `/pay/razorpay`, `/platform` → New school, notification opt-in
  in the profile menu.
- **API endpoints:** `GET /dashboard` · `GET/PUT /website` · `GET/POST /enquiries`, `PATCH /enquiries/:id`
  · `GET /public/sites/:slug`, `POST /public/sites/:slug/enquiries`, `GET /public/domains/:host`,
  `GET /public/tls-check` · `GET /push/key`, `POST/DELETE /push/subscriptions` ·
  `GET/POST /webhooks/whatsapp` · `POST /platform/organizations`.
- **Database changes:** `daily_metrics`, `push_subscriptions`, `website_sites`, `enquiries`
  (migration `dashboards_push_website`).
- **Jobs and notifications:** `metrics` hourly at :45 (IST); `enquiry_ack` WhatsApp; in-app → web
  push; WhatsApp delivery receipts drive the SMS fallback.
- **Permissions and scopes:** dashboard parts follow the caller's permissions (an accountant sees
  fees, not marks); `website.manage` for the website and enquiries; platform routes `@PlatformOnly`.
- **Edge cases:** org-wide owner on a branch screen gets a branch picker. A failed attempt
  followed by a capture on the same order records the money. A custom domain without a published
  site gets no certificate. A missing DLT template marks the SMS failed instead of sending
  unregistered text.
- **Acceptance tests:** `apps/api/test/dashboard.test.ts`, `fees.test.ts` (retry after failure,
  WhatsApp webhook), `tenancy.test.ts` (school onboarding), `env.test.ts` (production guard),
  `packages/providers/src/adapters.test.ts` (Razorpay, Meta, MSG91 contracts).
- **Out of scope:** branch comparison and chairman analytics (M6, FR-DSH-05/07); self-serve
  signup and billing (M7); virus scanning of uploads (M7, before parent uploads).
