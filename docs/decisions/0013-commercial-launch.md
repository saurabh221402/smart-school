# 0013 — Billing, signup, security and engagement (M7)

**Status:** accepted · 2026-12-23

| Topic | Decision |
| --- | --- |
| Billing model | Plans, add-ons, credit packs and coupons are rows edited by the platform admin; only arithmetic lives in code (`contracts/billing`). Quotes bill max(students, 150) per branch, discounts before GST, CGST+SGST when the school is in our state, else IGST. |
| Paying | Checkout issues a GST invoice first, then a gateway order on our own account. Only the verified webhook (shared `/webhooks/payments/:provider`) marks it paid and applies the stored `effect` (plan + period + credits, credit pack, or add-on). |
| Invoice numbers | `SS/<FY>/<n>` from `platform_counters` (no tenant column, so RLS cannot hide other schools' numbers) incremented under a row lock inside the paying transaction — gap-free and safe across schools. |
| Trial lifecycle | Computed from `plan_status` + `trial_ends_on` at request time (no dependency on the job running): trial → read-only 15 days (writes blocked except billing) → cancelled. The daily job sends reminders and persists the status. Unpaid renewals reuse the same path after a 15-day grace. |
| Signup | OTP-verified mobile, new organization on a 30-day Growth trial, first branch `MAIN`, owner session; the setup wizard does the rest. Existing mobiles must sign in instead. |
| 2FA | Second step by SMS code with a 5-minute signed challenge; platform admins always; owner/principal/accountant may opt in. Codes for the same mobile reuse the OTP service with a separate purpose. |
| Support sessions | Platform impersonation issues a 15-minute access token (no refresh) carrying `imp`; the audit log stores both identities. |
| Exports | Worker zips every table that has `organization_id` (RLS filters rows) minus internal tables and secret columns, plus stored files. |
| Chat | One thread per (child, guardian, teacher); in-app push only, no phone numbers; guardians limited to chat hours on working days; teachers can switch off; principals read threads only with a recorded reason. |
| Offline attendance | Roster cached on the phone; saves queued with the time they were made; the server applies last-write-wins against `updated_at` and audits dropped saves. Late syncs never alert parents for a past day. |
| Files | API and worker resolve relative storage paths from the repository root so both use one directory in development. |
