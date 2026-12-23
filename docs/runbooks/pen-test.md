# Penetration test (PRD 10.3 #10 — before R2 commercial launch, then yearly)

**Scope:** web app (all roles), API `/api/v1/*`, public school sites `/s/*`, webhooks, file downloads,
self-serve signup, billing checkout, platform console (with a dedicated test platform admin).
**Out of scope:** third-party providers (Razorpay, Meta, MSG91), denial-of-service.

**Environment:** a staging copy deployed from the release tag with mock providers
(`ALLOW_MOCK_PROVIDERS=true`) and seeded demo data (no real personal data).

**Accounts provided:** one per role (owner, principal, branch admin, accountant, teacher, staff, parent,
student, platform admin with 2FA) in two organizations, to test cross-tenant access.

**Must-test list:**
1. Tenant isolation: any id from organization B used by organization A → 404, never data.
2. Scope: teacher A accessing another section; parent accessing another child; student login when switched off.
3. AuthN: password policy, OTP brute force (attempt limits), refresh-token reuse, 2FA bypass, impersonation token reuse.
4. Payments: tampered amounts, forged webhooks (HMAC), replay, idempotency-key misuse.
5. Files: signed-URL tampering/expiry, upload type spoofing (magic bytes), path traversal in keys.
6. Injection: SQL (raw queries in reports/exports), stored XSS in names/notices rendered in PDFs and the public site.
7. CSP and headers, CORS, cookie flags, rate limits on public endpoints (signup, enquiries, OTP).
8. Billing: coupon abuse, read-only bypass, invoice number gaps.

**Deliverable:** report with CVSS scores; critical/high fixed before launch and re-tested; summary
appended to docs/security-review.md.
