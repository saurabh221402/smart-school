#!/bin/sh
# Creates the owner (migrations) and app (runtime, RLS-bound) roles on first boot (ADR 0002/0003).
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<SQL
CREATE ROLE smartschool_owner LOGIN PASSWORD '${DB_OWNER_PASSWORD}';
CREATE ROLE smartschool_app LOGIN PASSWORD '${DB_APP_PASSWORD}' NOBYPASSRLS NOSUPERUSER;
ALTER DATABASE smartschool OWNER TO smartschool_owner;
GRANT ALL ON SCHEMA public TO smartschool_owner;
ALTER SCHEMA public OWNER TO smartschool_owner;
SQL
