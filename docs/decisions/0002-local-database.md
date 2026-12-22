# 0002 — Local and test database

**Status:** accepted · 2026-12-23

**Context.** The primary development machine has no Docker. The PRD (11.2) names Docker Compose
and Testcontainers. Aurora DSQL was considered and rejected for these reasons:
- Row-level security and `set_config` are not documented.
- A transaction can change at most 3,000 rows.
- It uses optimistic concurrency only, with no blocking row locks.
- It has no pg-boss primitives.
- It allows one DDL statement per transaction.

**Decision.**
- PostgreSQL 16 runs via Homebrew. `docker-compose.yml` stays for CI and for developers who use Docker.
- Tests use a dedicated `smartschool_test` database, reset by `pnpm db:test:prepare`, instead of Testcontainers.
- There are two roles:
  - `smartschool_owner` owns the tables and runs migrations and seeds.
  - `smartschool_app` is used at runtime. It has NOBYPASSRLS and is not the table owner.

**Consequences.** CI uses a Postgres service container with `sql/init-roles.sql`.
