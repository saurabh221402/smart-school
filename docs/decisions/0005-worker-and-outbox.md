# 0005 — Worker, outbox and job queue

**Status:** accepted · 2026-12-23

**Decision.**
- **Outbox claims:** rows are claimed with `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)`
  in platform mode.
- **Handler context:** each handler runs in the event's own tenant context.
- **Retries and recovery:** backoff is 2^attempts seconds, capped at 1 hour. An event becomes
  `failed` after 8 attempts. Rows stuck in `processing` for more than 10 minutes are reset.
- **pg-boss for schedules:** pg-boss 12 runs scheduled jobs in its own `pgboss` schema over the
  owner connection, because it needs DDL rights to manage that schema. Business data is still read
  and written as the RLS-bound app role.
