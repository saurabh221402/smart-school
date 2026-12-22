# smartSchool — agent guide

Read docs/prd.md sections 0, 10.3, 11, 12, 13 and 17 before changing code. Decisions that
refine the PRD are in docs/decisions/ — read them too; they win over the PRD where they differ.

## Setup (once)
- Node 24 (`nvm use`), pnpm 12, PostgreSQL 16 (Homebrew locally, or `docker compose up postgres`).
- Roles/databases: see packages/db/sql/init-roles.sql (owner role runs migrations; app role is runtime, NOBYPASSRLS).
- `cp .env.example .env`

## Commands
- pnpm i                      install
- pnpm db:migrate             prisma migrate deploy + RLS/grants (packages/db/sql/post-migrate.sql)
- pnpm db:seed                reference data + demo school (password Demo@School2026)
- pnpm db:test:prepare        reset the test database (run before API/DB tests)
- pnpm dev                    api :4000, web :3000, worker
- pnpm lint | typecheck | test | build
- pnpm i18n:check             en/hi key parity
- New migration: cd packages/db && pnpm prisma migrate dev --name <name> && pnpm gen && pnpm tsx scripts/post-migrate.ts
  (Prisma 7 `migrate dev` does not regenerate the client — always run `pnpm gen`.)

## Hard rules
- Every API route declares @Public / @UserScoped / @PlatformOnly / @RequirePermission. A test fails CI otherwise.
- Tenant data only through `Db.tx` (the request's RLS transaction) or `db.run(ctx, fn)`. Never disable RLS.
  A query without context fails by design.
- New tenant table ⇒ `organization_id` column (+ `branch_id` where relevant). RLS is applied automatically
  by post-migrate.sql; add an index on organization_id.
- Money is integer paise (BigInt in DB). Never floats.
- Payments are marked paid only from verified webhooks or counter collection.
- Every create of payments or messages uses an Idempotency-Key.
- No secrets, tokens, OTPs, full phone numbers or names in logs (logger redacts; don't work around it).
- All UI text through i18n (packages/i18n/messages en.json + hi.json). ESLint `react/jsx-no-literals` enforces it.
- Screens must work at 360 px and on desktop. Use packages/ui components.
- External services only through packages/providers adapters.
- Out-of-scope or other-tenant ids return 404, never 403.
- Audit (AuditService.record) for money, marks, attendance, settings, roles, exports.

## Conventions
- API module: apps/api/src/modules/<module>/{*.controller,*.service,*.schemas,*.module}.ts
- Shared schemas/enums in packages/contracts; validate with ZBody/ZQuery (OpenAPI generated from Zod).
- Domain events: write to `outbox` in the same transaction; handlers in apps/worker/src/handlers.ts.
- Tests: requirement ID in test names, e.g. it('FR-FEE-06 collects partial payment'). API tests use
  apps/api/test/harness.ts (buildWorld, login, as).
- Scope filters: ScopeService.studentWhere / assertStudent / branchIds turn O/B/A/S into Prisma filters.
- Bulk writes (imports): set-based createMany in one transaction; see StudentsService.bulkAdmit.
- Decisions: docs/decisions/NNNN-title.md. Specs: docs/specs/NNN-slug.md from _template.md.
- Commits: Conventional Commits with requirement IDs.

## Ask the product owner before
Adding paid services, changing pricing/entitlements, deleting data, changing shipped columns, production deploys.
