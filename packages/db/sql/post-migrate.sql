-- Idempotent post-migration script (ADR 0003). Runs after every `prisma migrate deploy`
-- as the owner role. Applies tenant isolation (PRD 10.3 #1) generically, so a new
-- tenant table cannot ship without RLS. `__APP_ROLE__` is replaced with the runtime role.

CREATE SCHEMA IF NOT EXISTS app;

CREATE OR REPLACE FUNCTION app.is_platform() RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('app.platform', true), '') = 'on' $$;

CREATE OR REPLACE FUNCTION app.current_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

-- Raises when no context at all: "a query without tenant context must fail".
CREATE OR REPLACE FUNCTION app.current_org_id() RETURNS uuid
LANGUAGE plpgsql STABLE AS $$
DECLARE v text := nullif(current_setting('app.org_id', true), '');
BEGIN
  IF v IS NOT NULL THEN RETURN v::uuid; END IF;
  IF app.is_platform() OR app.current_user_id() IS NOT NULL THEN RETURN NULL; END IF;
  RAISE EXCEPTION 'smartschool: tenant context missing' USING ERRCODE = '42501';
END $$;

-- Generic policies on every public table that has organization_id.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND c.column_name = 'organization_id' AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.table_name);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON public.%I', r.table_name);
    EXECUTE format('DROP POLICY IF EXISTS platform_all ON public.%I', r.table_name);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON public.%I USING (organization_id = app.current_org_id()) WITH CHECK (organization_id = app.current_org_id())',
      r.table_name);
    EXECUTE format(
      'CREATE POLICY platform_all ON public.%I USING (app.is_platform()) WITH CHECK (app.is_platform())',
      r.table_name);
  END LOOP;
END $$;

-- Shared platform rows (organization_id IS NULL) readable by every tenant, writable only in
-- platform mode. Explicit allowlist: never audit_logs.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['roles', 'role_permissions', 'settings'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS shared_read ON public.%I', t);
    EXECUTE format('CREATE POLICY shared_read ON public.%I FOR SELECT USING (organization_id IS NULL)', t);
  END LOOP;
END $$;

-- User mode (after login, before choosing a membership): see own memberships and the names
-- of organizations/branches/roles they belong to (FR-AUTH-03 context switch).
DROP POLICY IF EXISTS self_read ON public.memberships;
CREATE POLICY self_read ON public.memberships FOR SELECT USING (user_id = app.current_user_id());

DROP POLICY IF EXISTS member_read ON public.branches;
CREATE POLICY member_read ON public.branches FOR SELECT USING (
  organization_id IN (SELECT m.organization_id FROM public.memberships m WHERE m.user_id = app.current_user_id()));

DROP POLICY IF EXISTS member_read ON public.roles;
CREATE POLICY member_read ON public.roles FOR SELECT USING (
  organization_id IN (SELECT m.organization_id FROM public.memberships m WHERE m.user_id = app.current_user_id()));

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON public.organizations;
DROP POLICY IF EXISTS platform_all ON public.organizations;
DROP POLICY IF EXISTS member_read ON public.organizations;
CREATE POLICY tenant_isolation ON public.organizations USING (id = app.current_org_id()) WITH CHECK (id = app.current_org_id());
CREATE POLICY platform_all ON public.organizations USING (app.is_platform()) WITH CHECK (app.is_platform());
CREATE POLICY member_read ON public.organizations FOR SELECT USING (
  id IN (SELECT m.organization_id FROM public.memberships m WHERE m.user_id = app.current_user_id()));

-- FR-BIL-09 partner data is platform-only (no tenant may read commissions or referrals).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['partners', 'partner_referrals', 'partner_commissions'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS platform_all ON public.%I', t);
    EXECUTE format('CREATE POLICY platform_all ON public.%I USING (app.is_platform()) WITH CHECK (app.is_platform())', t);
  END LOOP;
END $$;

-- Runtime role privileges. Audit log is append-only at the grant level (FR-AUD-01).
GRANT USAGE ON SCHEMA public, app TO __APP_ROLE__;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO __APP_ROLE__;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO __APP_ROLE__;
REVOKE UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM __APP_ROLE__;
REVOKE ALL ON public._prisma_migrations FROM __APP_ROLE__;
