# Security review — R1 (M5), 2026-12-23

Scope: PRD 10.3 items 1–10 and 10.4, checked against the code at the M5 commit. Each line is
**done**, **partial** (with the gap) or **open** (with the owner/milestone).

| # | Control | Status | Where / evidence |
| --- | --- | --- | --- |
| 1 | Tenant isolation, two layers | done | `ScopeService` + RLS on every `organization_id` table (`packages/db/sql/post-migrate.sql`); app role is NOBYPASSRLS; `app.current_org_id()` raises without context. Tests: `packages/db/src/rls.test.ts`, `apps/api/test/tenancy.test.ts` (other-tenant ids → 404). |
| 2 | Permission on every endpoint | done | `AccessGuard` fails closed; `apps/api/test/routes.test.ts` fails CI for any route without `@Public/@UserScoped/@PlatformOnly/@RequirePermission`. |
| 3 | ASVS L2 basics | done | Zod validation on every body/query; React output encoding; CSRF: access token is a bearer header held in memory, refresh cookie is `httpOnly; Secure; SameSite=Lax` and path-scoped; CORS allow-list = `WEB_ORIGIN`; `helmet` on the API; CSP, HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy` on the web (`apps/web/next.config.ts`); global rate limit 300/min/IP plus tighter limits on auth, invitations and public enquiries (5/min). |
| 3a | Dependency / secret scanning | done | CI runs `pnpm audit --prod` and gitleaks (`.github/workflows/ci.yml`); Dependabot opens weekly update PRs (`.github/dependabot.yml`). Also switch on Dependabot alerts in the repository settings. |
| 4 | Encryption | partial | TLS via Caddy (auto HTTPS, TLS 1.2+); AES-256-GCM field encryption for bank details / medical notes (`FieldCrypto`). **Gap:** stage-1 VM disk encryption depends on the host (enable encrypted volumes at the cloud provider); S3 adapter sets SSE-AES256. |
| 5 | Secrets | done | Only in `deploy/.env.production` (chmod 600, git-ignored). The API refuses to boot in production with development secrets, an `http://` origin, or mock providers without `ALLOW_MOCK_PROVIDERS=true` (`assertProductionSafe`, tested in `apps/api/test/env.test.ts`). Move to a secrets manager at stage 2. |
| 6 | Log redaction | done | pino redaction of tokens, OTPs, passwords, cookies, mobile, email (`apps/api/src/common/logging.ts`, `apps/worker/src/logger.ts`); audit payloads redact the same keys; logs carry ids, not names. |
| 7 | Files | done | Private storage, signed URLs (10 min), magic-byte type sniffing, 10 MB limit, keys scoped by organization. Every upload (student documents, homework, website images) is scanned by ClamAV (`clamd` sidecar, `VirusScanner` adapter) before it is stored; infected files are refused, and uploads fail closed (503) while the scanner is down. Production refuses `VIRUS_SCANNER=off` unless `ALLOW_UNSCANNED_UPLOADS=true`. Tests: `packages/providers/src/scanner.test.ts`, `apps/api/test/people.test.ts`, `apps/api/test/env.test.ts`. |
| 8 | Payments | done | Server-computed amounts; Razorpay `x-razorpay-signature` HMAC over the raw body (constant-time compare); raw events stored, unique per event; amount mismatch → failed; a failed attempt never blocks a later capture on the same order. Mock checkout is disabled in production unless explicitly allowed. |
| 9 | Staff least privilege | done | Platform users reach tenant data only through audited platform routes; support sessions (impersonation) need a reason, last 15 minutes, show a banner and stamp every audit row with the admin's id; platform admins always use 2FA. |
| 10 | Penetration test | planned | Scope and must-test list in docs/runbooks/pen-test.md; book before the first paid school. |
| 11 | Two-factor sign-in | done | SMS code after the password; required for platform admins, optional for owner/principal/accountant; OTP-only sign-in refused when on (FR-AUTH-06). |
| 12 | Data export and access | done | Full organization export (secrets excluded) and per-person data download (FR-AUD-02); breach impact and notification tooling (FR-AUD-03). |
| 13 | AI (M9) | done | Model reaches data only through fixed, scoped report tools under the caller's RLS transaction (no SQL); contacts redacted before sending; drafts need a human to save; per-branch and per-number daily caps; parent assistant limited to the sender's own children and escalates otherwise; production defaults to `AI_PROVIDER=off` and refuses `anthropic` without a key (ADR 0015, `apps/api/test/ai.test.ts`). |
| P1 | DPDP: privacy notice | done | Shown on the login screen (en/hi). |
| P2 | Data retention | done | `docs/data-retention.md`. |
| P3 | DPA with schools | open | Template to be drafted by a lawyer before R2 (`docs/legal/`). |
| P4 | Breach response | done | `docs/runbooks/breach.md`. |

## Webhooks and public endpoints reviewed

| Endpoint | Protection |
| --- | --- |
| `POST /webhooks/payments/:provider` | gateway signature, idempotent store |
| `GET/POST /webhooks/whatsapp` | verify-token handshake; `X-Hub-Signature-256` HMAC with the app secret; 404 when the provider has no webhooks |
| `POST /public/sites/:slug/enquiries` | 5/min/IP, honeypot field, mobile validation, published sites only |
| `GET /public/tls-check` | allows certificates only for app hosts, published school subdomains and verified custom domains |
| `GET /receipts/verify/:token` | random 128-bit token; shows first name and amount only |
| `GET /files/:key` | HMAC-signed, expiring URL |
| `POST /public/sites/:slug/applications`, `GET /public/applications/:token` | rate-limited; unguessable token; fee by verified webhook only |
| Inbound WhatsApp text → parent assistant | sender verified by WhatsApp signature; answers only for guardians with that registered number |

## Follow-ups (tracked)

1. ~~ClamAV scanning before parent uploads~~ done (row 7).
2. ~~Error tracking~~ done: Sentry-protocol adapter, off until `SENTRY_DSN` is set, personal data stripped. OpenTelemetry traces stay a stage-2 item.
3. Move secrets to a managed secrets store and enable disk encryption at stage 2.
4. Third-party penetration test (M7).
