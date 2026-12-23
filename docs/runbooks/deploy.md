# Deploy — stage 1 (one VM)

PRD 11.3 stage 1: a single Linux VM runs Postgres, API, worker, web, Caddy (automatic HTTPS) and a
nightly backup, using `deploy/docker-compose.prod.yml`. This is enough for the pilot and the first
~20 schools. Stage 2 (managed Postgres, object storage, separate workers) comes with M7.

## 1. Server

- Ubuntu 24.04 LTS, 4 vCPU / 8 GB RAM / 80 GB SSD with encrypted volumes, in an Indian region
  (data residency).
- Open ports 80 and 443 only. SSH with keys, no passwords.
- Install Docker Engine + compose plugin.
- `git clone https://github.com/saurabh221402/smart-school.git /opt/smartschool`

## 2. DNS

| Record | Value |
| --- | --- |
| `app.<domain>` A | VM IP |
| `*.<domain>` A | VM IP (school sites `{slug}.<domain>`) |

A school's own domain: the school points a CNAME (or A record) at the VM, and the admin enters the
domain on the Website screen. Caddy then obtains a certificate on first visit. `public/tls-check`
refuses certificates for any host that is not a published site.

## 3. Configuration

```sh
cd /opt/smartschool/deploy
cp .env.production.example .env.production && chmod 600 .env.production
# fill every empty value; generate secrets with: openssl rand -base64 48
```

The API refuses to start if any secret still has a development value, if `WEB_ORIGIN` is not
https, or if any provider is `mock` without `ALLOW_MOCK_PROVIDERS=true` (allowed only for demo
servers).

**Back up `FIELD_ENCRYPTION_KEY` separately** (password manager). Without it, encrypted fields
(bank details, medical notes) cannot be read from backups.

Provider setup:

- **Razorpay:** API keys (live). Webhook URL `https://app.<domain>/api/v1/webhooks/payments/razorpay`
  with events `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`. The secret goes in
  `PAYMENT_WEBHOOK_SECRET`.
- **WhatsApp / SMS:** follow `docs/runbooks/whatsapp-templates.md`.
- **Email:** any SMTP URL (Amazon SES SMTP recommended). Verify the sender domain (SPF/DKIM).

## 4. First start

```sh
cd /opt/smartschool/deploy
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d
docker compose -f docker-compose.prod.yml logs -f migrate api   # migrate must exit 0
curl -fsS https://app.<domain>/api/v1/health                    # {"status":"ok","db":"ok"}
```

Create the platform admin (reference data is loaded by the same script):

```sh
docker compose -f docker-compose.prod.yml run --rm \
  -e PLATFORM_ADMIN_EMAIL=you@yourcompany.in -e PLATFORM_ADMIN_MOBILE=+91XXXXXXXXXX -e PLATFORM_ADMIN_PASSWORD \
  migrate pnpm exec tsx scripts/create-platform-admin.ts
```

(`-e PLATFORM_ADMIN_PASSWORD` with no value takes it from your shell: `read -s PLATFORM_ADMIN_PASSWORD; export PLATFORM_ADMIN_PASSWORD`.)

Virus scanning: the `clamav` container loads its signatures for a few minutes after the first start; uploads answer
"scanning unavailable" (503) until it is ready. Check with
`docker compose -f docker-compose.prod.yml logs clamav | grep -i "listening"`, then upload the EICAR test file
(https://www.eicar.org) as a student document: it must be refused.

Then sign in at `https://app.<domain>/login`, open `/platform` and click **New school**. The owner
gets a WhatsApp invitation, sets a password, and the setup wizard walks them through classes,
staff, students and fees. Do **not** run the demo seed on production.

## 5. Updates (zero data loss)

```sh
cd /opt/smartschool && git pull
cd deploy
docker compose -f docker-compose.prod.yml build
docker compose -f docker-compose.prod.yml up -d    # migrate runs first; api/worker wait for it
```

Migrations are expand-then-contract (PRD 17.5): a release never drops or renames a column that the
previous release still reads.

**Rollback:** `git checkout <previous tag>` and repeat the build/up. The previous code still works
against the expanded schema.

## 6. Backups and restore

- The `backup` service writes `pg_dump -Fc` nightly to the `backups` volume and keeps 14 days.
- Copy them off the VM daily, e.g. with a cron job running `rclone copy` to another region.
- Uploaded files live in the `files` volume. Snapshot it with the VM disk, or switch to
  `STORAGE_PROVIDER=s3`.

Restore drill (do it once before the pilot, then quarterly):

```sh
docker compose -f docker-compose.prod.yml stop api worker web
docker compose -f docker-compose.prod.yml exec -T postgres pg_restore -U postgres -d smartschool --clean --if-exists < smartschool-<ts>.dump
docker compose -f docker-compose.prod.yml up -d
```

## 7. Monitoring

- Uptime check on `https://app.<domain>/api/v1/health` every minute; alert when `db` is not `ok`.
- Error tracking: set `SENTRY_DSN` (sentry.io, or a self-hosted GlitchTip) in `.env.production` and restart api and worker.
  Server errors (5xx) and outbox events that finally fail are reported with the correlation id and event type only;
  request data, users, cookies, local variables and contacts are stripped (`packages/providers/src/errors.ts`).
- `docker compose logs api worker`. Every error response carries a correlation id that the user
  sees, so search the logs for it.
- Worker health: the inbox shows `low_credits`, `reconciliation_mismatch` and similar items.
  Check the Platform screen daily during the pilot.

## 8. Demo server

Same steps with `ALLOW_MOCK_PROVIDERS=true` and all providers `mock`. Then run the demo seed:

```sh
docker compose -f docker-compose.prod.yml run --rm migrate pnpm exec tsx scripts/seed.ts
```

Mock checkout and mock messages then work for sales demos. Never point a demo server at real school data.
