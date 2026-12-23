# Stage 2 hosting (commercial launch)

Move from one VM (docs/runbooks/deploy.md) to managed services once there are ~20 paying schools
or any school above 3,000 students. Same images, same environment variables; only where things run changes.

| Part | Stage 1 | Stage 2 |
| --- | --- | --- |
| Database | Postgres 16 container + nightly `pg_dump` | Managed Postgres 16 (AWS RDS / GCP Cloud SQL, Mumbai region), Multi-AZ, PITR 7 days, encrypted storage |
| Files | `files` volume | S3-compatible bucket (`STORAGE_PROVIDER=s3`), private, SSE, versioning on, lifecycle: exports deleted after 7 days |
| API | 1 container | 2+ containers behind the load balancer (stateless; rate limits per instance — move to Redis when > 3 instances) |
| Worker | 1 container | 1 container for jobs + 1 for report cards/exports (`CHROMIUM_PATH`), scale on queue depth |
| Web | 1 container | 2 containers or a Node host with CDN in front for `/_next/static` |
| TLS / domains | Caddy on-demand TLS | Keep Caddy (or ALB + ACM for `app.` and wildcard; Caddy only for custom school domains) |
| Secrets | `.env.production` file | Secrets manager (AWS Secrets Manager / GCP Secret Manager) injected at start |
| Monitoring | uptime check + logs | + error tracking (Sentry DSN), metrics/traces (OpenTelemetry), log retention 30 days, alerts to on-call |

## Cut-over (zero data loss, < 30 minutes read-only)

1. Create the managed database; run `prisma migrate deploy` + `post-migrate` + `reference` against it (empty).
2. Put the school-facing app in maintenance: `ALLOW_MOCK_PROVIDERS` unchanged; set the app read-only by
   stopping the API and worker (parents see the offline page; payments in flight are confirmed by webhook retries).
3. `pg_dump -Fc` from stage 1 → `pg_restore` into the managed database. Verify row counts on
   organizations, students, invoices, payments, audit_logs.
4. Copy files: `rclone sync files-volume s3:bucket` (then set `STORAGE_PROVIDER=s3`).
5. Point `DATABASE_URL`/`DATABASE_APP_URL` to the managed database, start API + worker + web.
6. Smoke test: health, sign-in, receipt download (file from S3), mock-free payment of ₹1 on a test school, WhatsApp test.
7. Keep the stage-1 VM stopped (not deleted) for 14 days.

## Recovery targets

RPO 5 minutes (PITR), RTO 1 hour. Restore drill quarterly: restore PITR to a new instance and run the smoke test.
