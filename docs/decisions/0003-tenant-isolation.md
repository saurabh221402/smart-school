# 0003 — Tenant isolation with row-level security

**Status:** accepted · 2026-12-23

**Decision.** This implements PRD 10.3 #1.

**Generic policies.** `sql/post-migrate.sql` runs after every migration. It enables RLS on every
public table that has `organization_id` and creates two policies:
- `tenant_isolation`: `organization_id = app.current_org_id()`
- `platform_all`: `app.is_platform()`

A test asserts that no tenant table lacks RLS.

**Context per transaction.** `withContext()` opens a transaction and calls `set_config(..., true)`
for `app.org_id`, `app.branch_id`, `app.user_id` and `app.platform`. Because the settings are local
to the transaction, they never leak through pooled connections.

**Fail closed.** `app.current_org_id()` raises an error when the request has no org, user or
platform context.

**Modes.**
- `tenant`: a request with an active membership.
- `user`: signed in with no membership chosen yet. The user can read only their own memberships
  and those organization, branch and role names.
- `platform`: the staff console and worker infrastructure. Every write in this mode is audited.

**Shared rows.** `organization_id IS NULL` rows (system roles, role permissions, platform settings)
are readable by every tenant, through an explicit allowlist. Only platform mode can write them.

**Audit log.** It is append-only through grants: the app role has no UPDATE or DELETE on `audit_logs`.

**Exclusion.** Partial unique indexes are avoided because Prisma reports them as drift.
Invariants such as "one current academic year" are enforced with row locks in services.

**Consequences.**
- Branch scoping, meaning the B, A and S scopes, is enforced in the application layer, on top of
  organization-level RLS.
- Global identity tables (`users`, `refresh_tokens`, `otp_challenges`) are not tenant-owned.
  Code reads them only in the auth and IAM services.
