#!/bin/sh
# Nightly logical backup (PRD 10.4: RPO 24h at stage 1), 14 days kept. Copy /backups off the VM too.
set -eu
export PGPASSWORD="$POSTGRES_PASSWORD"
while true; do
  ts=$(date -u +%Y%m%dT%H%M%SZ)
  pg_dump -h postgres -U postgres -d smartschool -Fc -f "/backups/smartschool-$ts.dump.partial" \
    && mv "/backups/smartschool-$ts.dump.partial" "/backups/smartschool-$ts.dump" \
    && echo "backup ok $ts" || echo "backup FAILED $ts"
  find /backups -name 'smartschool-*.dump' -mtime +14 -delete
  sleep 86400
done
